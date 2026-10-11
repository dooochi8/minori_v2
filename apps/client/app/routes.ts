import { type RouteConfig, index, route } from "@react-router/dev/routes";

export default [
  index("routes/home.tsx"),
  route("login", "routes/login.tsx"),
  route("register", "routes/register.tsx"),
  route("settings", "routes/settings.tsx"),
  route("invitation/:invitationId", "routes/invitation.tsx"),
  route("verify-email", "routes/verify-email.tsx"),
] satisfies RouteConfig;
