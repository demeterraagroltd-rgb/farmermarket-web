const configured = process.env.NEXT_PUBLIC_TAWK_CHAT_URL?.trim();
export const chatUrl = configured && /^https:\/\/tawk\.to\/chat\/[\w-]+\/[\w-]+\/?$/.test(configured)
  ? configured
  : "https://tawk.to/chat/6b299f8084f28f4408a8e1a4/1kad9e4aj";
