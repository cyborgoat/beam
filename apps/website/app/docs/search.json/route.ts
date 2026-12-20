import { docPages } from "@/lib/documentation";
import { readArticle } from "@/lib/docs-content";

export const dynamic = "force-static";

export function GET() {
  return Response.json(docPages.flatMap(page => readArticle(page).entries));
}
