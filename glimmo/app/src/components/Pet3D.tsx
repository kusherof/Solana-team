// React-обёртки над 3D-сценой питомца: живой питомец на сцене и окно «Рассмотреть».
import { useEffect, useRef, useState } from "react";
import { PetStage3D, Reaction, StagePet } from "../game/stage3d";
import { webglOk } from "../game/arena3d";
import { loadPic, savePic } from "../game/piccache";
import { whenIdle } from "../game/studio";
import PetSvg from "./PetSvg";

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
  const key = `${dna.join(",")}|${stage}|${form}|${JSON.stringify(outfit ?? {})}`;
  const now = useRef({ dna, stage, form, outfit, sleepy, autoRotate });
  now.current = { dna, stage, form, outfit, sleepy, autoRotate };
  const [live, setLive] = useState(false);
  const known = useRef(false);
  // сцена строится после того, как страница показалась и ответила на нажатия
  useEffect(() => {
    const snapKey = `stage|${key}`;
    let stop = () => {};
    const start = () => {
      if (!host.current) return;
      const { sleepy, autoRotate, ...pet } = now.current;
      try {
        const s = new PetStage3D(host.current, pet, {
          zoom,
          autoRotate,
          onTap: () => tap.current?.(),
          onReady: () => setLive(true),
          onSnap: zoom || known.current ? undefined : (url, aspect) => void savePic(snapKey, `${aspect.toFixed(3)}|${url}`),
        });
        s.setSleepy(!!sleepy);
        st.current = s;
        if (stageRef) stageRef.current = s;
      } catch {
        /* видеокарта отказала: остаётся картинка */
      }
    };
    const wait = setTimeout(() => (stop = whenIdle(start)), 350);
    return () => {
      clearTimeout(wait);
      stop();
      st.current?.dispose();
      st.current = null;
      if (stageRef) stageRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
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
  return (
    <div ref={host} className={`pet3d ${live ? "is-live" : ""} ${className ?? ""}`} role="img" aria-label={label ?? "3D-питомец"} onClick={live ? undefined : onTap}>
      <Cover picKey={key} hidden={live} onKnown={() => (known.current = true)}>
        <PetSvg dna={dna} stage={stage} form={form} outfit={outfit} size={220} />
      </Cover>
    </div>
  );
}

/** Пока 3D готовится: снимок этой же сцены с прошлого раза, а если его нет, то портрет. */
function Cover({ picKey, hidden, onKnown, children }: { picKey: string; hidden: boolean; onKnown: () => void; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [pic, setPic] = useState<string | null | undefined>();
  const [gone, setGone] = useState(false);
  useEffect(() => {
    let on = true;
    setPic(undefined);
    loadPic(`stage|${picKey}`).then((v) => {
      if (!on) return;
      const cut = v?.indexOf("|") ?? -1;
      const b = box.current;
      // другой размер окна даёт другой кадр, тогда честнее показать портрет
      const fits = v && b && Math.abs(parseFloat(v) - b.clientWidth / Math.max(1, b.clientHeight)) < 0.04;
      if (fits) onKnown();
      setPic(fits ? v.slice(cut + 1) : null);
    });
    return () => {
      on = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picKey]);
  useEffect(() => {
    if (!hidden) return;
    const t = setTimeout(() => setGone(true), 500);
    return () => clearTimeout(t);
  }, [hidden]);
  if (gone) return null;
  return (
    <div ref={box} className="pet3d-cover" aria-hidden>
      {pic ? <img src={pic} alt="" draggable={false} /> : pic === null && children}
    </div>
  );
}
