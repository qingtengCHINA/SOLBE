/** The sample photo offered on the start page. Its source and licence are listed on the open-source page and in public/sample/README.txt. */
export const SAMPLE = 'sample/tent-at-dusk.jpg';
export async function samplePhoto(): Promise<File> {
  const r = await fetch(new URL(SAMPLE, document.baseURI));
  if (!r.ok) throw new Error(`sample: ${r.status}`);
  return new File([await r.blob()], SAMPLE.split('/').at(-1)!, { type: 'image/jpeg' });
}
