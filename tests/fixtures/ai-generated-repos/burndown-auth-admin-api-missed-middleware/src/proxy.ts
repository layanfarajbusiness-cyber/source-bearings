export const config = {
  matcher: ["/dashboard/:path*"],
};

export default function proxy() {
  auth().protect();
}
