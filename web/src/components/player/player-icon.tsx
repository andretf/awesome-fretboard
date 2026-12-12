export type IconName =
  | "play"
  | "pause"
  | "upload"
  | "reset"
  | "music"
  | "arrow"
  | "sound"
  | "mute"
  | "headphones"
  | "settings";

export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  const paths = {
    play: "m8 5 11 7-11 7Z",
    pause: "M8 5v14M16 5v14",
    upload: "M12 16V3m-5 5 5-5 5 5M4 16v5h16v-5",
    reset: "M5 5v14M19 5 8 12l11 7Z",
    music:
      "M9 18V5l12-2v13M9 8l12-2M9 18c0 1.7-1.6 3-3.5 3S2 20 2 18.5 3.6 16 5.5 16 9 16.3 9 18Zm12-2c0 1.7-1.6 3-3.5 3S14 18 14 16.5s1.6-2.5 3.5-2.5 3.5.3 3.5 2Z",
    arrow: "M5 12h14m-5-5 5 5-5 5",
    sound: "M3 9v6h4l5 4V5L7 9H3Zm12-1a5 5 0 0 1 0 8m2-11a9 9 0 0 1 0 14",
    mute: "M3 9v6h4l5 4V5L7 9H3Zm13 0 5 6m0-6-5 6",
    headphones:
      "M4 13v-1a8 8 0 0 1 16 0v1M4 13h3v7H5a2 2 0 0 1-2-2v-3a2 2 0 0 1 1-2Zm16 0h-3v7h2a2 2 0 0 0 2-2v-3a2 2 0 0 0-1-2Z",
    settings:
      "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Zm8 4c0-.5 0-1-.1-1.4l2-1.5-2-3.5-2.4 1a8 8 0 0 0-2.4-1.4L14.7 2h-4l-.4 3.2a8 8 0 0 0-2.4 1.4l-2.4-1-2 3.5 2 1.5a8 8 0 0 0 0 2.8l-2 1.5 2 3.5 2.4-1a8 8 0 0 0 2.4 1.4l.4 3.2h4l.4-3.2a8 8 0 0 0 2.4-1.4l2.4 1 2-3.5-2-1.5c.1-.4.1-.9.1-1.4Z",
  };
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={name === "play" ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  );
}
