import { goalToDistance } from '@offlead/core';

export function App() {
  const { target } = goalToDistance({ kind: 'time', minutes: 40 });
  return (
    <main className="mx-auto max-w-[560px] p-4">
      <h1 className="text-3xl font-black">Offlead</h1>
      <p>Scaffold is running. A 40-minute walk targets {(target / 1000).toFixed(2)} km.</p>
    </main>
  );
}
