// Browser GPS + OpenStreetMap Nominatim place name identification for Attendance Check-In & Check-Out.
// Never blocks check-in/out if reverse geocoding is slow; gracefully falls back to coordinates.

export interface DetectedLocation {
  lat?: number;
  lng?: number;
  location?: string;
  warning?: string;
}

export function getBrowserPosition(): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error('This browser does not support GPS location.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      resolve,
      (err) => {
        if (err.code === 1) {
          reject(
            new Error(
              'Location permission is blocked. Allow location access in your browser address bar to record your place.'
            )
          );
        } else if (err.code === 3) {
          reject(new Error('Finding your GPS location timed out.'));
        } else {
          reject(new Error('GPS location is currently unavailable.'));
        }
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
    );
  });
}

export async function reverseGeocodePlace(lat: number, lng: number): Promise<string> {
  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 5000);
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=14&addressdetails=1&lat=${lat}&lon=${lng}`,
      {
        signal: controller.signal,
        headers: { 'Accept-Language': 'en' },
      }
    );
    window.clearTimeout(timer);
    if (!res.ok) throw new Error('Reverse lookup failed');
    const json = await res.json();
    const a = json?.address || {};
    const place =
      a.city ||
      a.town ||
      a.village ||
      a.suburb ||
      a.hamlet ||
      a.municipality ||
      a.city_district ||
      a.county ||
      a.state_district ||
      a.state;
    const state = a.state;
    if (place && state && String(state).toLowerCase() !== String(place).toLowerCase()) {
      return `${place}, ${state}`.slice(0, 120);
    }
    if (place) return String(place).slice(0, 120);
    if (json?.display_name) return String(json.display_name).split(',')[0].slice(0, 120);
  } catch {
    // Fall back to exact coordinates so attendance punch still succeeds
  }
  return `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
}

export async function detectCurrentLocation(): Promise<DetectedLocation> {
  try {
    const pos = await getBrowserPosition();
    const lat = Math.round(pos.coords.latitude * 1e6) / 1e6;
    const lng = Math.round(pos.coords.longitude * 1e6) / 1e6;
    const location = await reverseGeocodePlace(lat, lng);
    return { lat, lng, location };
  } catch (err: any) {
    return { warning: err?.message || 'Location could not be detected.' };
  }
}

export function buildMapUrl(lat?: number | null, lng?: number | null): string | null {
  if (lat == null || lng == null) return null;
  return `https://www.google.com/maps?q=${lat},${lng}`;
}
