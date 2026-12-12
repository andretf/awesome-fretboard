"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import {
  INSTRUMENT_KINDS,
  INSTRUMENT_SPECS,
  type InstrumentKind,
} from "@/lib/instrument";

type BodyChoice = InstrumentKind | "auto";

function positionList(button: HTMLButtonElement, list: HTMLElement) {
  const rect = button.getBoundingClientRect();
  if (rect.bottom <= 0 || rect.top >= window.innerHeight) {
    list.hidePopover();
    return;
  }
  list.style.top = `${rect.bottom + 4}px`;
  list.style.left = `${rect.left}px`;
  list.style.width = `${rect.width}px`;
  list.style.maxHeight = `${Math.max(0, window.innerHeight - rect.bottom - 12)}px`;
}

export function PlayerBodySelector({
  choice,
  detected,
  title,
  disabled,
  onChange,
}: {
  choice: BodyChoice;
  detected: InstrumentKind;
  title: string;
  disabled: boolean;
  onChange: (choice: BodyChoice) => void;
}) {
  const id = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const options = [
    {
      value: "auto" as const,
      label: `Auto: ${INSTRUMENT_SPECS[detected].label}`,
    },
    ...INSTRUMENT_KINDS.map((kind) => ({
      value: kind,
      label: INSTRUMENT_SPECS[kind].label,
    })),
  ];
  const selectedIndex = options.findIndex((option) => option.value === choice);

  useEffect(() => {
    const position = () => {
      const button = buttonRef.current;
      const list = listRef.current;
      if (!button || !list?.matches(":popover-open")) return;
      positionList(button, list);
    };
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    return () => {
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
    };
  }, []);

  function choose(index: number) {
    const option = options[index];
    if (!option) return;
    onChange(option.value);
    listRef.current?.hidePopover();
    buttonRef.current?.focus();
  }

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (!open) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        listRef.current?.showPopover();
      }
      return;
    }

    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        setActive((index) => Math.min(index + 1, options.length - 1));
        break;
      case "ArrowUp":
        event.preventDefault();
        setActive((index) => Math.max(index - 1, 0));
        break;
      case "Home":
        event.preventDefault();
        setActive(0);
        break;
      case "End":
        event.preventDefault();
        setActive(options.length - 1);
        break;
      case "Enter":
      case " ":
        event.preventDefault();
        choose(active);
        break;
      case "Tab":
        listRef.current?.hidePopover();
        break;
    }
  }

  return (
    <div
      className="text-[8px] tracking-wider text-[#93a58e] max-md:flex-1"
      title={title}
    >
      <span>BODY</span>
      <button
        ref={buttonRef}
        type="button"
        role="combobox"
        aria-label="Instrument body"
        aria-expanded={open}
        aria-controls={id}
        aria-activedescendant={open ? `${id}-option-${active}` : undefined}
        aria-haspopup="listbox"
        popoverTarget={id}
        disabled={disabled}
        onKeyDown={onKeyDown}
        className="mt-1 flex min-w-36 max-w-60 items-center justify-between gap-3 rounded-md border border-[#354430] bg-[#19251d] px-3 py-2 text-left text-[11px] text-[#d3ddcc] max-md:w-full max-md:min-w-0 max-md:max-w-none"
      >
        <span className="truncate">{options[selectedIndex]?.label}</span>
        <svg
          aria-hidden="true"
          width="12"
          height="12"
          viewBox="0 0 12 12"
          fill="none"
        >
          <path
            d="m2 4 4 4 4-4"
            stroke="currentColor"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>
      <div
        id={id}
        ref={listRef}
        popover="auto"
        role="listbox"
        aria-label="Instrument bodies"
        onToggle={() => {
          const button = buttonRef.current;
          const list = listRef.current;
          const isOpen = !!list?.matches(":popover-open");
          setOpen(isOpen);
          if (!isOpen || !button || !list) return;
          if (
            window.innerHeight - button.getBoundingClientRect().bottom <
            Math.min(200, window.innerHeight / 3)
          )
            button.scrollIntoView({ block: "center" });
          positionList(button, list);
          setActive(Math.max(0, selectedIndex));
        }}
        className="fixed inset-auto m-0 overflow-y-auto rounded-md border border-[#405038] bg-[#19251d] p-1 text-[11px] text-[#d3ddcc] shadow-xl"
      >
        {options.map((option, index) => (
          <div
            id={`${id}-option-${index}`}
            key={option.value}
            role="option"
            aria-selected={option.value === choice}
            className={`cursor-pointer rounded px-2 py-2 ${index === active ? "bg-[#293a25] text-[#d9e9c9]" : ""}`}
            onMouseDown={(event) => event.preventDefault()}
            onMouseMove={() => setActive(index)}
            onClick={() => choose(index)}
          >
            {option.label}
          </div>
        ))}
      </div>
    </div>
  );
}
