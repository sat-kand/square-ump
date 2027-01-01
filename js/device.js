// What someone is using, as far as a browser says so truthfully: the kind of device, system, browser and size, never enough to pick one
// device out. What a browser no longer tells is left empty, not guessed: Android's version in new Chrome (always "10; K"), macOS after
// 10.15, and Windows 11, which calls itself 10.
export function deviceInfo(ua, { app = false, width = 0, height = 0, touchMac = false } = {}) {
  const v = re => { const m = re.exec(ua); return m ? +m[1] : null; };
  const ipad = /iPad/.test(ua) || touchMac, android = /Android/.test(ua);
  const os = /iPhone|iPod/.test(ua) ? 'iOS' : ipad ? 'iPadOS' : android ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Macintosh/.test(ua) ? 'macOS' : /CrOS/.test(ua) ? 'ChromeOS' : /Linux/.test(ua) ? 'Linux' : 'Other';
  const osMajor = os === 'iOS' || os === 'iPadOS' ? v(/OS (\d+)[._]/) : android && !/Android 10; K/.test(ua) ? v(/Android (\d+)/) : null;
  const [browser, browserMajor] = /Edg/.test(ua) ? ['Edge', v(/Edg\w*\/(\d+)/)] : /SamsungBrowser/.test(ua) ? ['Samsung Internet', v(/SamsungBrowser\/(\d+)/)] : /Firefox|FxiOS/.test(ua) ? ['Firefox', v(/(?:Firefox|FxiOS)\/(\d+)/)]
    : /Chrome|CriOS/.test(ua) ? ['Chrome', v(/(?:Chrome|CriOS)\/(\d+)/)] : /Safari|AppleWebKit/.test(ua) ? ['Safari', v(/Version\/(\d+)/)] : ['Other', null];
  return { form: os === 'iOS' || (android && /Mobile/.test(ua)) ? 'phone' : ipad || android ? 'tablet' : 'desktop', mode: app ? 'installed' : 'browser', os, osMajor, browser, browserMajor,
    size: width < 400 ? 'xs' : width < 640 ? 'sm' : width < 1024 ? 'md' : width < 1440 ? 'lg' : 'xl', orientation: height > width ? 'portrait' : 'landscape' };
}
/** Opened from the home screen, not in a browser's tab. (navigator.standalone: iPhone and iPad.) */
export const isInstalled = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
/** This browser, now. An iPad says it is a Mac: only touch tells them apart. */
export const thisDevice = () => deviceInfo(navigator.userAgent, { app: isInstalled(), width: innerWidth, height: innerHeight, touchMac: /Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1 });

// Told to the service worker (sw.js) when the server is there again, or is to be given its full time.
export const serverThere = () => { try { navigator.serviceWorker.controller.postMessage('try'); } catch { /* none */ } };
