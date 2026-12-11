import { Composition } from "remotion";
import "../../app/src/fonts";
import "../../app/src/tokens.css";
import { FPS } from "./beats";
import { HEIGHT, WIDTH } from "./nemu/camera";
import { DURATION, PvDrop } from "./scenes/PvDrop";
import { Tour, TOUR_SECONDS } from "./tour/Tour";

export const Root: React.FC = () => (
  <>
    <Composition id="PvDrop" component={PvDrop} durationInFrames={DURATION * FPS} fps={FPS} width={WIDTH} height={HEIGHT} />
    <Composition id="Tour" component={Tour} durationInFrames={Math.round(TOUR_SECONDS * FPS)} fps={FPS} width={WIDTH} height={HEIGHT} />
  </>
);
