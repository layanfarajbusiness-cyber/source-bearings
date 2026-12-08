export function demoMode(): boolean {
  return (
    process.env.NODE_ENV === 'development' &&
    process.env.SOURCE_BEARINGS_DEMO === '1'
  );
}
