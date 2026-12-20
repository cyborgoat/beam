import { Article, articleMetadata } from "@/components/docs/article";
import { docPages } from "@/lib/documentation";

type Props = { params: Promise<{ slug: string }> };

export function generateStaticParams() {
  return docPages.map(({ slug }) => ({ slug }));
}

export async function generateMetadata({ params }: Props) {
  return articleMetadata((await params).slug);
}

export default async function DocPage({ params }: Props) {
  return <Article slug={(await params).slug} />;
}
