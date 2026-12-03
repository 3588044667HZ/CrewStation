import { type ComponentProps } from "solid-js"

export const Mark = (props: { class?: string; width?: number | string; height?: number | string }) => {
  return (
    <svg
      data-component="logo-mark"
      classList={{ [props.class ?? ""]: !!props.class }}
      viewBox="0 0 24 24"
      width={props.width}
      height={props.height}
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <g transform="translate(12 12)" stroke="var(--icon-strong-base)" stroke-width="2.2" stroke-linecap="round">
        <path d="M-7.8 -4.5A9 9 0 0 1 -4.5 -7.8" />
        <path d="M4.5 -7.8A9 9 0 0 1 7.8 -4.5" />
        <path d="M7.8 4.5A9 9 0 0 1 4.5 7.8" />
        <path d="M-4.5 7.8A9 9 0 0 1 -7.8 4.5" />
      </g>
      <circle cx="12" cy="4.2" r="1.2" fill="var(--icon-strong-base)" />
      <circle cx="19.8" cy="12" r="1.2" fill="var(--icon-strong-base)" />
      <circle cx="12" cy="19.8" r="1.2" fill="var(--icon-strong-base)" />
      <circle cx="4.2" cy="12" r="1.2" fill="var(--icon-strong-base)" />
      <circle cx="12" cy="12" r="4.4" fill="var(--icon-base)" />
      <circle cx="12" cy="12" r="1.4" fill="var(--icon-strong-base)" />
    </svg>
  )
}

export const Splash = (props: Pick<ComponentProps<"svg">, "ref" | "class">) => {
  return (
    <svg
      ref={props.ref}
      data-component="logo-splash"
      classList={{ [props.class ?? ""]: !!props.class }}
      viewBox="0 0 100 100"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <g transform="translate(50 50)" stroke="var(--icon-strong-base)" stroke-width="9" stroke-linecap="round">
        <path d="M-32 -18A38 38 0 0 1 -18 -32" />
        <path d="M18 -32A38 38 0 0 1 32 -18" />
        <path d="M32 18A38 38 0 0 1 18 32" />
        <path d="M-18 32A38 38 0 0 1 -32 18" />
      </g>
      <circle cx="50" cy="16" r="5" fill="var(--icon-strong-base)" />
      <circle cx="84" cy="50" r="5" fill="var(--icon-strong-base)" />
      <circle cx="50" cy="84" r="5" fill="var(--icon-strong-base)" />
      <circle cx="16" cy="50" r="5" fill="var(--icon-strong-base)" />
      <circle cx="50" cy="50" r="18" fill="var(--icon-base)" />
      <circle cx="50" cy="50" r="6" fill="var(--icon-strong-base)" />
    </svg>
  )
}

export const Logo = (props: { class?: string }) => {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 234 42"
      fill="none"
      classList={{ [props.class ?? ""]: !!props.class }}
    >
      <g transform="translate(0 7)">
        <Mark width={28} height={28} />
      </g>
      <text
        x="36"
        y="29"
        fill="var(--icon-strong-base)"
        font-family="Inter, ui-sans-serif, system-ui, sans-serif"
        font-size="27"
        font-weight="600"
        letter-spacing="-0.6"
      >
        CrewStation
      </text>
    </svg>
  )
}
