/** Make a card, a picture or a video. The Library screen loads this file's default export. */
import { useState } from "react";
import { Icon, Segmented } from "@/ui";
import { emptyCard } from "./api";
import Card from "./Card";
import Picture from "./Picture";
import Video, { emptyVideo } from "./Video";
import "./make.css";

const WHAT = [
  { value: "card", label: <><Icon name="edit" size={18} />Card</> }, { value: "picture", label: <><Icon name="image" size={18} />Picture</> }, { value: "video", label: <><Icon name="video" size={18} />Video</> },
] as const;

export default function Make() {
  const [what, setWhat] = useState<(typeof WHAT)[number]["value"]>("card");
  // kept here, so looking at another tab and coming back loses nothing
  const [card, setCard] = useState(emptyCard), [video, setVideo] = useState(emptyVideo);
  return (
    <div className="make">
      <Segmented label="What to make" value={what} options={WHAT} onChange={setWhat} />
      {what === "card" ? <Card form={card} setForm={setCard} /> : what === "picture" ? <Picture /> : <Video form={video} setForm={setVideo} />}
    </div>
  );
}
