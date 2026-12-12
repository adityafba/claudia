import { PlanetScreen } from "@/game/planet/PlanetScreen";

export const metadata = { title: "Planet · Claudia" };

export default async function PlanetPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <PlanetScreen key={id} id={id} />;
}
