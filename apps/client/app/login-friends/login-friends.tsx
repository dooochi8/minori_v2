import { useState, type ReactNode } from "react";

import { FRIENDS, type Friend } from "./friend-bodies";
import { greetingAt, type FriendsMood } from "./friends-mood";
import "./styles.css";

type Look = { readonly eyes: "blinking" | "open" | "closed" | "happy"; readonly mouth: "smile" | "laugh" | "round" };

const LOOKS: Readonly<Record<FriendsMood, Look>> = {
  resting: { eyes: "blinking", mouth: "smile" },
  watching: { eyes: "open", mouth: "smile" },
  hiding: { eyes: "closed", mouth: "smile" },
  sending: { eyes: "open", mouth: "smile" },
  delighted: { eyes: "happy", mouth: "laugh" },
  puzzled: { eyes: "open", mouth: "round" },
};

const LINES: Readonly<Record<Exclude<FriendsMood, "resting">, string>> = {
  watching: "ゆっくりね",
  hiding: "見てないよ",
  sending: "まっててね",
  delighted: "やったね",
  puzzled: "あれれ？",
};

const HAPPY_EYES = <path className="login-friend__line" d="M-19 2 Q-13 -7 -7 2 M7 2 Q13 -7 19 2" />;

const OPEN_EYES = (
  <>
    <ellipse className="login-friend__eye" cx="-13" cy="0" rx="4.6" ry="5.8" />
    <ellipse className="login-friend__eye" cx="13" cy="0" rx="4.6" ry="5.8" />
    <circle className="login-friend__glint" cx="-11.4" cy="-2.2" r="1.7" />
    <circle className="login-friend__glint" cx="14.6" cy="-2.2" r="1.7" />
  </>
);

const EYES: Readonly<Record<Look["eyes"], ReactNode>> = {
  blinking: (
    <>
      <g className="login-friend__blink">{OPEN_EYES}</g>
      <g className="login-friend__beam">{HAPPY_EYES}</g>
    </>
  ),
  open: OPEN_EYES,
  closed: <path className="login-friend__line" d="M-19 -1 Q-13 6 -7 -1 M7 -1 Q13 6 19 -1" />,
  happy: HAPPY_EYES,
};

const MOUTHS: Readonly<Record<Look["mouth"], ReactNode>> = {
  smile: <path className="login-friend__line" d="M-5 8 Q0 13.5 5 8" />,
  laugh: <path className="login-friend__eye" d="M-7 7 Q0 9 7 7 Q6 17 0 17 Q-6 17 -7 7 Z" />,
  round: <ellipse className="login-friend__eye" cx="0" cy="11" rx="3" ry="3.6" />,
};

function FriendFigure({ friend, look }: { readonly friend: Friend; readonly look: Look }) {
  return (
    <svg className="login-friend" data-friend={friend.id} viewBox="0 0 100 104">
      <ellipse className="login-friend__shadow" cx="50" cy="100" rx="34" ry="4" />
      <g className="login-friend__figure">
        {friend.body}
        <g transform={`translate(${friend.face.x} ${friend.face.y})`}>
          <g className="login-friend__face">
            <ellipse className="login-friend__cheek" cx="-24" cy="9" rx="6.4" ry="4.4" />
            <ellipse className="login-friend__cheek" cx="24" cy="9" rx="6.4" ry="4.4" />
            {EYES[look.eyes]}
            {MOUTHS[look.mouth]}
          </g>
        </g>
      </g>
    </svg>
  );
}

function Bubble({ mood }: { readonly mood: FriendsMood }) {
  const [greeting] = useState(() => greetingAt(new Date()));
  return (
    <div key={mood} className="login-friends__bubble">
      {mood === "resting" ? (
        <>
          <span className="login-friends__words login-friends__words--first">おかえり</span>
          <span className="login-friends__words login-friends__words--second">{greeting}</span>
        </>
      ) : (
        <span className="login-friends__words">{LINES[mood]}</span>
      )}
    </div>
  );
}

export function LoginFriends({ mood }: { readonly mood: FriendsMood }) {
  return (
    <div className="login-friends" data-mood={mood} aria-hidden="true">
      <span className="login-friends__bit" data-bit="star" />
      <span className="login-friends__bit" data-bit="dot" />
      <span className="login-friends__bit" data-bit="cloud" />
      <Bubble mood={mood} />
      <span className="login-friends__ground" />
      {FRIENDS.map((friend) => <FriendFigure key={friend.id} friend={friend} look={LOOKS[mood]} />)}
    </div>
  );
}
