import { avatar } from "../avatar";
import SimliGemini from "../SimliGemini";

// The card inside the website bubble (public/bubble.js opens it in an iframe), laid out like Neha's.
export default function Embed() {
  return <SimliGemini avatarName={avatar.name} variant="card" autoStart />;
}
