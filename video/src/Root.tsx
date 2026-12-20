import React from "react";
import { Composition } from "remotion";
import "./theme";
import { Intro } from "./Intro";
import { Outro } from "./Outro";
import { Full, FULL_FRAMES } from "./Full";

export const Root: React.FC = () => (
  <>
    <Composition id="Intro" component={Intro} durationInFrames={900} fps={30} width={1920} height={1080} />
    <Composition id="Outro" component={Outro} durationInFrames={300} fps={30} width={1920} height={1080} />
    <Composition id="Full" component={Full} durationInFrames={FULL_FRAMES} fps={30} width={1920} height={1080} />
  </>
);
