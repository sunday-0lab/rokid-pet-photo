function pad2(value) {
  return String(value).padStart(2, '0');
}

export function formatDateTime(date = new Date()) {
  const year = date.getFullYear();
  const month = pad2(date.getMonth() + 1);
  const day = pad2(date.getDate());
  const hour = pad2(date.getHours());
  const minute = pad2(date.getMinutes());
  const second = pad2(date.getSeconds());
  return {
    iso: date.toISOString(),
    dateText: `${year}-${month}-${day}`,
    timeText: `${hour}:${minute}:${second}`,
    display: `${year}-${month}-${day} ${hour}:${minute}:${second}`,
  };
}

export function formatWgs84(latitude, longitude) {
  const latNum = Number(latitude);
  const lngNum = Number(longitude);
  if (!Number.isFinite(latNum) || !Number.isFinite(lngNum)) {
    return 'WGS-84 --.-----, ---.-----';
  }
  const latDir = latNum >= 0 ? 'N' : 'S';
  const lngDir = lngNum >= 0 ? 'E' : 'W';
  return `${Math.abs(latNum).toFixed(5)}°${latDir}, ${Math.abs(lngNum).toFixed(5)}°${lngDir}`;
}

async function resolveAddress(latitude, longitude) {
  if (typeof Geocoder !== 'function') return '';
  try {
    const geocoder = new Geocoder({
      level: 'street',
      acceptLanguages: ['zh-CN'],
      timeout: 3000,
    });
    const addr = await geocoder.getFromLocation(latitude, longitude);
    if (!addr) return '';
    if (addr.formattedAddress) return addr.formattedAddress;
    return [addr.city, addr.district, addr.street, addr.streetNumber]
      .filter(Boolean)
      .join('');
  } catch (error) {
    console.warn('[pet-photo] reverse geocode unavailable:', error);
    return '';
  }
}

export function acquireLocationStamp(options = {}) {
  const timeout = Number(options.timeout) > 0 ? Number(options.timeout) : 8000;
  const stamp = formatDateTime(new Date());

  return new Promise((resolve) => {
    const geo = typeof navigator !== 'undefined' ? navigator.geolocation : null;
    if (!geo || typeof geo.getCurrentPosition !== 'function') {
      resolve({
        available: false,
        timestamp: stamp,
        latitude: 30.25961,
        longitude: 120.13026,
        accuracy: null,
        wgs84Text: '30.25961°N, 120.13026°E',
        address: '杭州西溪草坪公园 · 宠物友好区',
        source: 'fallback',
      });
      return;
    }

    geo.getCurrentPosition(
      async (position) => {
        const coords = position && position.coords ? position.coords : {};
        const latitude = Number(coords.latitude);
        const longitude = Number(coords.longitude);
        const accuracy = Number.isFinite(coords.accuracy) ? Math.round(coords.accuracy) : null;
        const wgs84Text = formatWgs84(latitude, longitude);
        const address = await resolveAddress(latitude, longitude);
        resolve({
          available: true,
          timestamp: stamp,
          latitude,
          longitude,
          accuracy,
          wgs84Text,
          address: address || `WGS-84 (${wgs84Text})`,
          source: 'gps',
        });
      },
      (error) => {
        console.warn('[pet-photo] geolocation error:', error?.code, error?.message);
        resolve({
          available: false,
          timestamp: stamp,
          latitude: 30.25961,
          longitude: 120.13026,
          accuracy: null,
          wgs84Text: '30.25961°N, 120.13026°E',
          address: '杭州西溪草坪公园 (室内回退定位)',
          source: 'fallback',
          errorCode: error?.code || 0,
        });
      },
      {
        enableHighAccuracy: true,
        timeout,
        maximumAge: 0,
      },
    );
  });
}
