"use client";

import Image from "next/image";
import { useEffect, useState } from "react";

const mode = process.env.NEXT_PUBLIC_SITE_THEME;
const start = Date.parse("2026-12-01T00:00:00+01:00");
const end = Date.parse("2027-01-07T00:00:00+01:00");

export function useChristmas() {
  const [active, setActive] = useState(mode === "christmas");
  useEffect(() => {
    if (mode && mode !== "auto") return;
    const sync = () => {
      const now = Date.now();
      setActive(now >= start && now < end);
    };
    sync();
    const timer = window.setInterval(sync, 60000);
    return () => window.clearInterval(timer);
  }, []);
  return active;
}

export function ChristmasRibbon() {
  return <div className="flex items-center justify-center gap-3 border-b-2 border-[#ebc673] bg-[#951c34] px-2 py-2 text-center text-xs font-semibold text-white">
    <span aria-hidden className="text-[#ffdc87]">✦ ❄</span>
    Merry Christmas from Farmer Market
    <span aria-hidden className="text-[#ffdc87]">❄ ✦</span>
  </div>;
}

export function Ornaments() {
  return <svg aria-hidden="true" viewBox="0 0 200 170" className="pointer-events-none absolute right-0 top-0 w-[26%] max-w-52">
    <defs>
      <radialGradient id="berry" cx=".3" cy=".25" r=".8">
        <stop stopColor="#ff7370"/><stop offset=".55" stopColor="#cd1936"/><stop offset="1" stopColor="#790e27"/>
      </radialGradient>
      <linearGradient id="champagne">
        <stop stopColor="#c88323"/><stop offset=".4" stopColor="#fff4b5"/><stop offset="1" stopColor="#df992d"/>
      </linearGradient>
    </defs>
    {[[32,48,18],[99,113,34],[165,64,24]].map(([x,y,r],i) =>
      <g key={x} transform={`translate(${x} ${y})`}>
        <path d={`M0 0V-${y}`} stroke="#ffe9a3" strokeWidth="2"/>
        <rect x="-7" y={-r-7} width="14" height="10" rx="2" fill="url(#champagne)"/>
        <circle r={r} fill={i===1 ? "url(#berry)" : "url(#champagne)"}/>
        <path d="M0 -20 Q2 -2 18 0 Q2 2 0 20 Q-2 2 -18 0 Q-2 -2 0 -20" transform={`scale(${r/28})`} fill={i===1 ? "#ffe899" : "#fffcef"}/>
        <ellipse cx={-r*.45} cy={-r*.48} rx={r*.15} ry={r*.09} fill="white" opacity=".65"/>
      </g>)}
    <path fill="#ffe19a" d="M46 96l3 11 9 3-9 3-3 11-3-11-9-3 9-3zm104 33 3 9 8 3-8 3-3 9-3-9-8-3 8-3zM70 27l2 7 7 2-7 2-2 7-2-7-7-2 7-2z"/>
  </svg>;
}


export function CreditPortrait() {
  const festive = useChristmas();
  return <Image width={1254} height={1254} sizes="(min-width: 1024px) 560px, 100vw"
    unoptimized={!festive}
    src={festive ? "/christmas-professionals.png" : "https://res.cloudinary.com/hr9pb13k/image/upload/v1787880745/Promo_image1.png"}
    alt="Two smiling professionals representing public and private sector applicants"
    className="aspect-square w-full object-contain" />;
}

export function SantaHat() {
  return <svg aria-hidden="true" viewBox="0 0 36 24" className="absolute -left-2 -top-3 w-8 -rotate-12">
    <path fill="#d71938" stroke="#99132b" d="M4 14Q12 -1 20 2Q25 4 33 19L11 20L13 9Z"/>
    <path fill="#fffaf3" stroke="#d2c4bb" d="M9 16Q18 12 32 16Q36 18 32 23Q20 20 10 23Q6 21 9 16Z"/>
    <circle cx="5" cy="15" r="4.5" fill="#fffaf3" stroke="#d2c4bb"/>
  </svg>;
}

