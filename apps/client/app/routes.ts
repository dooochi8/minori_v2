import { type RouteConfig, index, route } from "@react-router/dev/routes";

export default [
  index("routes/register.tsx"),
  route("verify-email", "routes/verify-email.tsx"),
] satisfies RouteConfig;
