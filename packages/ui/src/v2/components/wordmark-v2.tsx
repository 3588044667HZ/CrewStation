import type { ComponentProps } from "solid-js"

export function WordmarkV2(props: Pick<ComponentProps<"svg">, "class">) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 720 129"
      fill="none"
      classList={{ [props.class ?? ""]: !!props.class }}
    >
      <g opacity="0.55">
        <text
          x="0"
          y="104"
          fill="currentColor"
          font-family="Inter, ui-sans-serif, system-ui, sans-serif"
          font-size="104"
          font-weight="600"
          letter-spacing="-3"
          textLength="720"
          lengthAdjust="spacing"
        >
          CrewStation
        </text>
      </g>
    </svg>
  )
}
