/** "12.3456°N, 7.8901°W" — compact hemisphere-tagged coordinates. */
export const formatCoords = (latitude: number, longitude: number): string => {
  const lat = `${Math.abs(latitude).toFixed(4)}°${latitude >= 0 ? "N" : "S"}`;
  const lng = `${Math.abs(longitude).toFixed(4)}°${longitude >= 0 ? "E" : "W"}`;
  return `${lat}, ${lng}`;
};
