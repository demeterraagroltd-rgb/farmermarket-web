"use client";
import { measure } from "../../lib/measure";
import { chatUrl } from "../../lib/chat";
export function ChatLink() {
  const phone = process.env.NEXT_PUBLIC_WHATSAPP_NUMBER?.trim() || "";
  const style = "shrink-0 font-semibold text-primary hover:underline";
  return <>
      <a href={chatUrl} onClick={()=>measure("chat")} target="_blank" rel="noopener noreferrer" className={style}>Live chat ↗</a>
    {/^[1-9]\d{7,14}$/.test(phone) &&
      <a href={"https://wa.me/"+phone} target="_blank" rel="noopener noreferrer" className={style}>WhatsApp ↗</a>}
  </>;
}
