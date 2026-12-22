"use client";

import { usePathname } from "next/navigation";
import { useState } from "react";
import { measure } from "../../lib/measure";
import { chatUrl } from "../../lib/chat";

export function StoreChat() {
  const path = usePathname();
  if (!["/", "/groceries", "/credit", "/marketplace"].includes(path) && !path.startsWith("/marketplace/")) return null;
  return <ChatPanel />;
}

function ChatPanel() {
  const [state, setState] = useState<"idle" | "open" | "minimized">("idle");
  const open = state === "open";
  return (
    <aside aria-label="Customer support" className="fixed bottom-4 right-4 z-40">
      {state !== "idle" && (
        <section hidden={!open} className="w-[min(380px,calc(100vw-2rem))] overflow-hidden rounded-2xl bg-white shadow-2xl">
          <div className="flex items-center justify-between bg-emerald-950 px-4 py-3 text-sm text-white">
            <a href={chatUrl} target="_blank" rel="noopener noreferrer" className="underline">Open in new tab ↗</a>
            <button type="button" onClick={() => setState("minimized")}>Minimize chat</button>
          </div>
          <iframe title="Farmer Market live chat" src={chatUrl} referrerPolicy="no-referrer"
            className="block h-[min(540px,calc(100dvh-6rem))] w-full border-0" />
        </section>
      )}
      {!open && <button type="button" onClick={() => { measure("chat"); setState("open"); }}
        className="rounded-full bg-emerald-900 px-5 py-3 text-sm font-bold text-white shadow-lg hover:bg-emerald-800">
        Live chat
      </button>}
    </aside>
  );
}
