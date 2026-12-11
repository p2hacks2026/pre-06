import { Composition } from "remotion";
import "../../app/src/fonts";
import "../../app/src/tokens.css";
import { FPS } from "./beats";
import { HEIGHT, WIDTH } from "./nemu/camera";
import { DURATION, PvDrop } from "./scenes/PvDrop";

export const Root: React.FC = () => (
  <>
    <Composition id="PvDrop" component={PvDrop} durationInFrames={DURATION * FPS} fps={FPS} width={WIDTH} height={HEIGHT} />
  </>
);
