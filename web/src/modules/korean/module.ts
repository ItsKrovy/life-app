import { Languages } from "lucide-react";
import type { LifeModule } from "../types";
import { KoreanPage } from "./page";
import { KoreanWidget } from "./widget";
export const koreanModule: LifeModule={id:"korean",title:"Korean",description:"Three words a day, with a patient tutor.",href:"/korean",icon:Languages,accent:"violet",blobPrefix:"korean/",Page:KoreanPage,Widget:KoreanWidget};
