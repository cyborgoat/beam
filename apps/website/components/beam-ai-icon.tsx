import Image from "next/image";
import artwork from "../../../packages/ai-chat/icon.webp";

export function BeamAIIcon({ size }: { size: number }) {
  return <Image src={artwork} width={size} height={size} alt="" />;
}
