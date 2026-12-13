import type { View } from 'react-native';
import html2canvas from 'html2canvas';

export async function capturePoster(view: View): Promise<string> {
  const element = view as unknown as HTMLElement;
  const canvas = await html2canvas(element, {
    scale: 1080 / element.getBoundingClientRect().width,
    logging: false,
    useCORS: true,
    onclone: (document, copy) => {
      // Render the same centered cover crop in the PNG as on screen.
      for (const image of copy.querySelectorAll('img')) {
        const surface = document.createElement('div');
        surface.style.cssText = image.style.cssText;
        surface.style.backgroundImage = `url(${JSON.stringify(image.src)})`;
        surface.style.backgroundSize = 'cover';
        surface.style.backgroundPosition = 'center';
        image.replaceWith(surface);
      }
    },
  });
  const poster = document.createElement('canvas');
  poster.width = 1080;
  poster.height = 1920;
  const context = poster.getContext('2d');
  if (!context) throw new Error('Canvas 2D unavailable');
  context.drawImage(canvas, 0, 0, poster.width, poster.height);
  return poster.toDataURL('image/png');
}
