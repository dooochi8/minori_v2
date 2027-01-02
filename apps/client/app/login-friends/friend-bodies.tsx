import type { ReactNode } from "react";

export type Friend = {
  readonly id: "nashi" | "donguri" | "kaki" | "mame" | "ichigo";
  readonly face: { readonly x: number; readonly y: number };
  readonly body: ReactNode;
};

export const FRIENDS: readonly Friend[] = [
  {
    id: "nashi",
    face: { x: 50, y: 70 },
    body: (
      <>
        <path className="login-friend__stem" d="M50 18 C49 12 51 7 55 4" />
        <path className="login-friend__leaf" d="M54 12 C60 2 73 2 79 7 C74 17 62 19 54 12 Z" />
        <path className="login-friend__skin" d="M50 15 C63 15 67 29 71 42 C76 56 91 62 91 79 C91 94 75 100 50 100 C25 100 9 94 9 79 C9 62 24 56 29 42 C33 29 37 15 50 15 Z" />
      </>
    ),
  },
  {
    id: "donguri",
    face: { x: 50, y: 69 },
    body: (
      <>
        <path className="login-friend__skin" d="M17 46 C15 74 30 100 50 100 C70 100 85 74 83 46 Z" />
        <path className="login-friend__stem" d="M50 22 C50 16 49 13 46 9" />
        <path className="login-friend__cap" d="M50 18 C74 18 90 31 90 45 C90 52 84 54 76 52 C68 56 59 52 50 55 C41 52 32 56 24 52 C16 54 10 52 10 45 C10 31 26 18 50 18 Z" />
      </>
    ),
  },
  {
    id: "kaki",
    face: { x: 50, y: 66 },
    body: (
      <>
        <path className="login-friend__skin" d="M50 27 C79 25 95 41 95 64 C95 88 77 100 50 100 C23 100 5 88 5 64 C5 41 21 25 50 27 Z" />
        <path className="login-friend__leaf" d="M50 31 C41 42 29 42 24 34 C30 25 40 23 47 25 C46 20 47 16 50 13 C53 16 54 20 53 25 C60 23 70 25 76 34 C71 42 59 42 50 31 Z" />
      </>
    ),
  },
  {
    id: "mame",
    face: { x: 50, y: 62 },
    body: (
      <>
        <path className="login-friend__stem" d="M50 26 C50 20 50 16 50 12" />
        <path className="login-friend__leaf" d="M50 15 C38 18 29 13 27 3 C39 -1 48 4 50 15 Z M50 15 C62 18 71 13 73 3 C61 -1 52 4 50 15 Z" />
        <rect className="login-friend__skin" x="19" y="22" width="62" height="78" rx="31" />
      </>
    ),
  },
  {
    id: "ichigo",
    face: { x: 50, y: 62 },
    body: (
      <>
        <path className="login-friend__skin" d="M50 100 C36 99 9 74 11 48 C12 33 29 28 50 31 C71 28 88 33 89 48 C91 74 64 99 50 100 Z" />
        <path className="login-friend__seed" d="M28 46 v3 M72 46 v3 M35 84 v3 M65 84 v3 M50 90 v3" />
        <path className="login-friend__leaf" d="M50 36 C45 43 38 43 35 37 C28 41 21 39 19 33 C28 24 40 23 48 27 L50 18 L54 27 C62 23 73 25 81 33 C79 39 72 41 65 37 C62 43 55 43 50 36 Z" />
      </>
    ),
  },
];
