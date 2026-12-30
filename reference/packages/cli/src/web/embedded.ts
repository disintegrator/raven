// The browser scripts, already built. Empty when run from source: they are then built on first use
// (bundle.ts). A release binary has this file replaced by the scripts themselves (scripts/build.ts).
const embedded: { main?: string; viewer?: string } = {};
export default embedded;
