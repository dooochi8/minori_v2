import { type RouteConfig, index, route } from "@react-router/dev/routes";

const developmentRoutes = [
  route("ai/shared-form", "routes/shared-form.tsx"),
];

export default [
  index("routes/home.tsx"),
  route("login", "routes/login.tsx"),
  route("register", "routes/register.tsx"),
  route("settings", "routes/settings.tsx"),
  route("usage", "routes/usage.tsx"),
  route("members", "routes/members.tsx"),
  route("ops", "routes/ops.tsx"),
  route("garden-application", "routes/garden-application.tsx"),
  route("invitation/:invitationId", "routes/invitation.tsx"),
  route("ai/mail", "routes/mail.tsx"),
  route("ai/seisaku", "routes/seisaku.tsx"),
  route("ai/nurie", "routes/nurie.tsx"),
  route("ai/illust", "routes/illust.tsx"),
  route("ai/youroku", "routes/youroku.tsx"),
  route("ai/geki", "routes/geki.tsx"),
  route("ai/kotoba", "routes/kotoba.tsx"),
  route("ai/otayori", "routes/otayori.tsx"),
  route("ai/denwa", "routes/denwa.tsx"),
  route("ai/hiyari", "routes/hiyari.tsx"),
  route("ai/asobi", "routes/asobi.tsx"),
  route("ai/ehon", "routes/ehon.tsx"),
  ...(import.meta.env.DEV ? developmentRoutes : []),
  route("image-prep", "routes/image-prep.tsx"),
  route("runs", "routes/runs.tsx"),
  route("runs/:runId", "routes/run.tsx"),
  route("shared", "routes/shared.tsx"),
  route("shared/:shareId", "routes/shared-artifact.tsx"),
  route("verify-email", "routes/verify-email.tsx"),
  route("legal/:document", "routes/legal.tsx"),
  route("support", "routes/support.tsx"),
  route("*", "routes/not-found.tsx"),
] satisfies RouteConfig;
