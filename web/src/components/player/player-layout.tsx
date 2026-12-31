"use client";

import Link from "next/link";
import type { ChangeEvent, RefObject } from "react";
import { Icon } from "./player-icon";

export function PlayerHeader({
  engineLoaded,
  loading,
  input,
}: {
  engineLoaded: boolean;
  loading: boolean;
  input: RefObject<HTMLInputElement | null>;
}) {
  return (
    <header className="flex h-12 items-center gap-12 border-b border-[#253028] px-4 sm:px-6 lg:px-8 max-lg:gap-8 max-md:h-16 max-md:gap-5">
      <Link
        className="flex items-center gap-3 font-display text-2xl font-extrabold tracking-tight max-md:text-xl"
        href="/"
        aria-label="Awesome Fretboard home"
      >
        <svg
          className="size-[34px] shrink-0"
          viewBox="0 0 64 64"
          role="img"
          aria-label="Awesome Fretboard"
        >
          <rect width="64" height="64" rx="14" fill="#18251c" />
          <rect
            x="1"
            y="1"
            width="62"
            height="62"
            rx="13"
            fill="none"
            stroke="#40533a"
            strokeWidth="2"
          />
          <g
            fill="none"
            stroke="#a9c78f"
            strokeLinecap="round"
          >
            <path d="M15 13v38M23 13v38M32 13v38M41 13v38M49 13v38" strokeWidth="1.5" opacity=".78" />
            <path d="M12 22h40M12 32h40M12 42h40" strokeWidth="2" />
          </g>
          <circle cx="32" cy="32" r="7" fill="#c0efa5" />
          <path d="M28.5 36.5l3.1-9h1.1l3.1 9h-2l-.6-2h-2.2l-.6 2h-1.9Zm3-3.6h1.3l-.6-2.2-.7 2.2Z" fill="#1d3019" />
        </svg>
        Awesome Fretboard
        <span className="ml-px rounded-[3px] border border-[#34412f] px-[5px] py-1 text-[8px] font-medium tracking-[1.4px] text-[#91a18e] max-md:hidden">
          STUDIO
        </span>
      </Link>
      <nav
        className="flex flex-1 items-stretch justify-between self-stretch text-xs max-md:hidden"
        aria-label="Main"
      >
        <span className="flex items-center border-b-2 border-accent">
          Practice room
        </span>
        <span className="flex items-center gap-2 text-[11px] text-muted max-lg:hidden">
          <span className="size-1.5 rounded-full bg-[#8fb67b]" /> Local-first.
          Just you and your guitar.
        </span>
      </nav>
    </header>
  );
}

export function ScoreImporter({
  engineLoaded,
  loading,
  dragging,
  input,
  chooseFile,
  setDragging,
  importFile,
}: {
  engineLoaded: boolean;
  loading: boolean;
  dragging: boolean;
  input: RefObject<HTMLInputElement | null>;
  chooseFile: (event: ChangeEvent<HTMLInputElement>) => void;
  setDragging: (dragging: boolean) => void;
  importFile: (file: File) => void;
}) {
  return (
    <section className="grid items-center gap-8 py-2 sm:grid-cols-2 max-md:gap-4">
      <div>
        <h1 className="m-0 font-display text-4xl font-semibold leading-tight tracking-tight max-md:text-3xl">
          Find your way around the fretboard.
        </h1>
        <p className="mt-4 text-xs text-muted max-md:leading-7">
          Your music, a new perspective. See every note come to life.
        </p>
      </div>
      <div
        className={`flex w-full max-w-sm items-center gap-4 justify-self-end rounded-lg border border-dashed border-[#46553e] bg-[#131e17] p-4 max-md:max-w-none max-md:justify-self-stretch ${dragging ? "border-accent bg-[#283c21]" : ""}`}
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          const file = event.dataTransfer.files[0];
          if (file && engineLoaded && !loading) void importFile(file);
        }}
      >
        <div className="grid size-10 shrink-0 place-items-center rounded-full border border-[#3a4b32] bg-[#202e1d] text-accent">
          <Icon name="upload" size={24} />
        </div>
        <div>
          <h2 className="mb-2 text-sm font-medium">Bring your own music</h2>
          <p className="mb-2 text-[11px] text-muted">
            Drop a score here, or{" "}
            <button
              className="text-accent underline decoration-from-font underline-offset-2"
              onClick={() => input.current?.click()}
              disabled={!engineLoaded || loading}
            >
              browse files
            </button>
          </p>
          <span className="text-[8px] tracking-wide text-[#77866e]">
            GUITAR PRO &nbsp; / &nbsp; MUSICXML &nbsp; / &nbsp; UP TO 20 MB
          </span>
        </div>
      </div>
      <input
        ref={input}
        className="sr-only"
        type="file"
        aria-label="Import score file"
        accept=".gp,.gp3,.gp4,.gp5,.gp6,.gp7,.gp8,.gpx,.xml,.musicxml,.mxl"
        onChange={chooseFile}
        disabled={!engineLoaded || loading}
      />
    </section>
  );
}

export function PracticeTip({
  engineLoaded,
  loading,
  reloadDemo,
}: {
  engineLoaded: boolean;
  loading: boolean;
  reloadDemo: () => void;
}) {
  return (
    <section className="flex items-center gap-4 py-8 max-md:flex-wrap max-md:gap-3 max-md:px-0.5 max-md:py-6">
      <span className="mt-0.5 self-start font-mono text-[10px] text-[#7a956b]">
        01 /
      </span>
      <div>
        <h3 className="mb-2 text-[11px] font-medium text-[#bccfb0]">
          Slow is smooth. Smooth is fast.
        </h3>
        <p className="m-0 text-[10px] text-[#7b8f74] max-md:max-w-60 max-md:text-[9px] max-md:leading-7">
          Start at 50% speed and use the timeline to revisit tricky passages.
        </p>
      </div>
      <button
        className="ml-auto flex shrink-0 items-center gap-3 text-[10px] text-accent max-md:ml-8"
        disabled={!engineLoaded || loading}
        onClick={reloadDemo}
      >
        Reload demo <Icon name="arrow" size={16} />
      </button>
    </section>
  );
}

export function PlayerFooter() {
  return (
    <footer className="mx-4 grid grid-cols-2 gap-5 border-t border-[#253327] py-6 text-[9px] text-[#758b6c] sm:mx-6 lg:mx-8 max-md:grid-cols-1 max-md:gap-4 max-md:text-[8px] max-md:leading-7">
      <span className="text-xs font-semibold text-[#b3c6a6]">
        Awesome Fretboard{" "}
        <span className="ml-4 text-[9px] font-normal text-[#657f5e] max-md:text-[8px]">
          A little more connected to your instrument.
        </span>
      </span>
      <span>
        Virtual sounds sends your score to the audio API, which caches it temporarily in memory.{" "}
        <span className="px-2.5 text-[#48594c]">/</span> Powered by{" "}
        <a
          className="underline underline-offset-2"
          href="https://alphatab.net"
          target="_blank"
          rel="noreferrer"
        >
          alphaTab
        </a>
      </span>
    </footer>
  );
}
