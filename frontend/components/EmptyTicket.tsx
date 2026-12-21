import Image from "next/image";

export function EmptyTicket({ className = "" }: { className?: string }) {
  return <Image src="/studio/send.webp" alt="" width={88} height={88} unoptimized
    className={`mx-auto mb-4 drop-shadow-md ${className}`} />;
}
