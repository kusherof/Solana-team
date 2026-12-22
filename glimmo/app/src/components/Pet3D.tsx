// React-обёртки над 3D-сценой питомца: живой питомец на сцене и окно «Рассмотреть».
import { useEffect, useRef, useState } from "react";
import { PetStage3D, Reaction, StagePet } from "../game/stage3d";
import { webglOk } from "../game/arena3d";

const GL = typeof document !== "undefined" && webglOk();

/** Показывать питомцев в 3D (можно выключить на слабом телефоне). */
export function use3D(): [boolean, (v: boolean) => void] {
  const [on, set] = useState(() => {
    try {
      return GL && localStorage.getItem("glimmo-3d") !== "0";
    } catch {
      return GL;
    }
  });
  const change = (v: boolean) => {
    set(v && GL);
    try {
      localStorage.setItem("glimmo-3d", v ? "1" : "0");
    } catch {
      /* пусто */
    }
  };
  return [on, change];
}
export const has3D = () => GL;

type Props = StagePet & {
  className?: string;
  zoom?: boolean;
  autoRotate?: boolean;
  sleepy?: boolean;
  onTap?: () => void;
  /** смена значения проигрывает реакцию */
  reaction?: { kind: Reaction; key: number } | null;
  /** внешний доступ к сцене (сброс вида и т.п.) */
  stageRef?: React.MutableRefObject<PetStage3D | null>;
  label?: string;
  /** что питомец сейчас говорит: рот двигается, пока звучит реплика */
  say?: { text: string; key: number } | null;
};

export function Pet3DView({ dna, stage, form, outfit, className, zoom, autoRotate, sleepy, onTap, reaction, stageRef, label, say }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const st = useRef<PetStage3D | null>(null);
  const tap = useRef(onTap);
  tap.current = onTap;
  useEffect(() => {
    if (!host.current) return;
    const s = new PetStage3D(host.current, { dna, stage, form, outfit }, { zoom, autoRotate, onTap: () => tap.current?.() });
    st.current = s;
    if (stageRef) stageRef.current = s;
    return () => {
      s.dispose();
      st.current = null;
      if (stageRef) stageRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const key = `${dna.join(",")}|${stage}|${form}|${JSON.stringify(outfit ?? {})}`;
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    st.current?.setPet({ dna, stage, form, outfit });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  useEffect(() => st.current?.setSleepy(!!sleepy), [sleepy]);
  useEffect(() => st.current?.setAutoRotate(!!autoRotate), [autoRotate]);
  useEffect(() => {
    if (reaction) st.current?.play(reaction.kind);
  }, [reaction?.key]);
  useEffect(() => {
    if (say) st.current?.talk(say.text);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [say?.key]);
  return <div ref={host} className={`pet3d ${className ?? ""}`} role="img" aria-label={label ?? "3D-питомец"} />;
}
