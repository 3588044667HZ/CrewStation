import { ListenerAuth } from "@/server/listener-auth"
import { ServerAuth } from "@/server/auth"
import { ServerAuth as ServerTokenAuth } from "@crewstation/server/auth"
import { timingSafeEqual } from "node:crypto"
import { Effect, Encoding, Layer, Redacted } from "effect"
import { HttpEffect, HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/unstable/http"
import { HttpApiError, HttpApiMiddleware } from "effect/unstable/httpapi"
import { hasPtyConnectTicketURL } from "@/server/shared/pty-ticket"
import { isPublicUIPath } from "@/server/shared/public-ui"

const AUTH_TOKEN_QUERY = "auth_token"
const WWW_AUTHENTICATE = 'Basic realm="Secure Area"'

// Avoid HttpApiSecurity alternatives here: Effect security middleware wraps the
// full handler, so a downstream failure can make the next auth alternative run
// and remap an authorized NotFound into Unauthorized.
export class Authorization extends HttpApiMiddleware.Service<Authorization>()(
  "@opencode/ExperimentalHttpApiAuthorization",
  {
    error: HttpApiError.UnauthorizedNoContent,
  },
) {}

export class PtyConnectAuthorization extends HttpApiMiddleware.Service<PtyConnectAuthorization>()(
  "@opencode/ExperimentalHttpApiPtyConnectAuthorization",
  {
    error: HttpApiError.UnauthorizedNoContent,
  },
) {}

function emptyCredential() {
  return {
    username: "",
    password: Redacted.make(""),
  }
}

function decodeCredential(input: string) {
  return Effect.fromResult(Encoding.decodeBase64String(input)).pipe(
    Effect.match({
      onFailure: emptyCredential,
      onSuccess: (header) => {
        const separator = header.indexOf(":")
        if (separator === -1) return emptyCredential()
        return {
          username: header.slice(0, separator),
          password: Redacted.make(header.slice(separator + 1)),
        }
      },
    }),
  )
}

function credentialFromRequest(request: HttpServerRequest.HttpServerRequest) {
  return credentialFromURL(new URL(request.url, "http://localhost"), request)
}

function credentialFromURL(url: URL, request: HttpServerRequest.HttpServerRequest) {
  const token = url.searchParams.get(AUTH_TOKEN_QUERY)
  if (token) return decodeCredential(token)
  const match = /^Basic\s+(.+)$/i.exec(request.headers.authorization ?? "")
  if (match) return decodeCredential(match[1])
  return Effect.succeed(emptyCredential())
}

function accessTokenFromRequest(request: HttpServerRequest.HttpServerRequest) {
  return ServerTokenAuth.accessTokenFromRequest({
    authorization: request.headers.authorization,
    url: new URL(request.url, "http://localhost"),
  })
}

function unauthorized() {
  return Effect.gen(function* () {
    yield* HttpEffect.appendPreResponseHandler((_request, response) =>
      Effect.succeed(HttpServerResponse.setHeader(response, "www-authenticate", WWW_AUTHENTICATE)),
    )
    return yield* new HttpApiError.Unauthorized({})
  })
}

function rawUnauthorized() {
  return HttpServerResponse.empty({
    status: 401,
    headers: { "www-authenticate": WWW_AUTHENTICATE },
  })
}

function safeText(left: string, right: string) {
  const a = Buffer.from(left)
  const b = Buffer.from(right)
  if (a.length !== b.length) return false
  return timingSafeEqual(a, b)
}

function validateToken<A, E, R>(effect: Effect.Effect<A, E, R>, token: string) {
  return Effect.gen(function* () {
    if (yield* Effect.promise(() => ServerTokenAuth.tokens.verifyAccess(token))) return yield* effect
    return yield* unauthorized()
  })
}

function validateRawToken<A, E, R>(effect: Effect.Effect<A, E, R>, token: string) {
  return Effect.gen(function* () {
    if (yield* Effect.promise(() => ServerTokenAuth.tokens.verifyAccess(token))) return yield* effect
    return rawUnauthorized()
  })
}

function validateInternalToken<A, E, R>(effect: Effect.Effect<A, E, R>, token: string, expected: Redacted.Redacted) {
  if (safeText(token, Redacted.value(expected))) return effect
  return unauthorized()
}

function validateRawInternalToken<A, E, R>(effect: Effect.Effect<A, E, R>, token: string, expected: Redacted.Redacted) {
  if (safeText(token, Redacted.value(expected))) return effect
  return Effect.succeed(rawUnauthorized())
}

function validateCredential<A, E, R>(
  effect: Effect.Effect<A, E, R>,
  credential: ServerAuth.DecodedCredentials,
  config: ServerAuth.Info,
) {
  return Effect.gen(function* () {
    if (!ServerAuth.required(config)) return yield* effect
    if (!ServerAuth.authorized(credential, config)) return yield* unauthorized()
    return yield* effect
  })
}

function validateRawCredential<A, E, R>(
  effect: Effect.Effect<A, E, R>,
  credential: ServerAuth.DecodedCredentials,
  config: ServerAuth.Info,
) {
  if (!ServerAuth.required(config)) return effect
  if (!ServerAuth.authorized(credential, config)) return Effect.succeed(rawUnauthorized())
  return effect
}

function rawPublicRequest(request: HttpServerRequest.HttpServerRequest, url: URL) {
  return (
    request.method === "OPTIONS" ||
    ServerTokenAuth.isPublicAuthPath(request.method, url.pathname) ||
    isPublicUIPath(request.method, url.pathname)
  )
}

export const authorizationRouterMiddleware = HttpRouter.middleware()(
  Effect.gen(function* () {
    const policy = yield* ListenerAuth.Service
    if (policy.mode === "token") {
      return (effect: Effect.Effect<HttpServerResponse.HttpServerResponse, unknown>) =>
        Effect.gen(function* () {
          const request = yield* HttpServerRequest.HttpServerRequest
          const url = new URL(request.url, "http://localhost")
          if (request.method === "OPTIONS") return yield* effect
          if (ServerTokenAuth.isPublicAuthPath(request.method, url.pathname)) return yield* effect
          if (isPublicUIPath(request.method, url.pathname)) return yield* effect
          const token = accessTokenFromRequest(request)
          if (!token) return rawUnauthorized()
          return yield* validateRawInternalToken(effect, token, policy.token)
        })
    }
    const config = policy.mode === "password" ? policy.config : yield* ServerAuth.Config
    if (!ServerAuth.required(config)) return (effect) => effect
    return (effect: Effect.Effect<HttpServerResponse.HttpServerResponse, unknown>) =>
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest
        const url = new URL(request.url, "http://localhost")
        if (rawPublicRequest(request, url)) return yield* effect
        const accessToken = accessTokenFromRequest(request)
        if (accessToken) return yield* validateRawToken(effect, accessToken)
        return yield* credentialFromURL(url, request).pipe(
          Effect.flatMap((credential) => validateRawCredential(effect, credential, config)),
        )
      })
  }),
)

export const authorizationLayer = Layer.effect(
  Authorization,
  Effect.gen(function* () {
    const policy = yield* ListenerAuth.Service
    if (policy.mode === "token") {
      return Authorization.of((effect) =>
        Effect.gen(function* () {
          const request = yield* HttpServerRequest.HttpServerRequest
          const url = new URL(request.url, "http://localhost")
          if (request.method === "OPTIONS") return yield* effect
          if (ServerTokenAuth.isPublicAuthPath(request.method, url.pathname)) return yield* effect
          const token = accessTokenFromRequest(request)
          if (!token) return yield* unauthorized()
          return yield* validateInternalToken(effect, token, policy.token)
        }),
      )
    }
    const config = policy.mode === "password" ? policy.config : yield* ServerAuth.Config
    if (!ServerAuth.required(config)) return Authorization.of((effect) => effect)
    return Authorization.of((effect) =>
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest
        const url = new URL(request.url, "http://localhost")
        if (request.method === "OPTIONS") return yield* effect
        if (ServerTokenAuth.isPublicAuthPath(request.method, url.pathname)) return yield* effect
        const accessToken = accessTokenFromRequest(request)
        if (accessToken) return yield* validateToken(effect, accessToken)
        return yield* credentialFromRequest(request).pipe(
          Effect.flatMap((credential) => validateCredential(effect, credential, config)),
        )
      }),
    )
  }),
)

export const ptyConnectAuthorizationLayer = Layer.effect(
  PtyConnectAuthorization,
  Effect.gen(function* () {
    const policy = yield* ListenerAuth.Service
    if (policy.mode === "token") {
      return PtyConnectAuthorization.of((effect) =>
        Effect.gen(function* () {
          const request = yield* HttpServerRequest.HttpServerRequest
          const url = new URL(request.url, "http://localhost")
          if (request.method === "OPTIONS") return yield* effect
          if (hasPtyConnectTicketURL(url)) return yield* effect
          const token = accessTokenFromRequest(request)
          if (!token) return yield* unauthorized()
          return yield* validateInternalToken(effect, token, policy.token)
        }),
      )
    }
    const config = policy.mode === "password" ? policy.config : yield* ServerAuth.Config
    if (!ServerAuth.required(config)) return PtyConnectAuthorization.of((effect) => effect)
    return PtyConnectAuthorization.of((effect) =>
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest
        const url = new URL(request.url, "http://localhost")
        if (request.method === "OPTIONS") return yield* effect
        if (hasPtyConnectTicketURL(url)) return yield* effect
        const accessToken = accessTokenFromRequest(request)
        if (accessToken) return yield* validateToken(effect, accessToken)
        return yield* credentialFromURL(url, request).pipe(
          Effect.flatMap((credential) => validateCredential(effect, credential, config)),
        )
      }),
    )
  }),
)
