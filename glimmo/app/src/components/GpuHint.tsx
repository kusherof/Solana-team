// Подсказка для ноутбуков с двумя видеокартами: сайт сам выбрать мощную не может, это решает Windows.
import { useState } from "react";
import { gpuKind, gpuShort } from "../game/gpu";
import { savedLevel } from "../game/perf";

const KEY = "glimmo-gpu-hint";
const WIN = typeof navigator !== "undefined" && /Windows/.test(navigator.userAgent);

export function GpuSteps() {
  const soft = gpuKind() === "soft";
  return soft ? (
    <p>
      Браузер рисует игру процессором, без видеокарты. Откройте настройки браузера, раздел «Система», включите аппаратное ускорение (пункт про графику) и перезапустите браузер.
    </p>
  ) : (
    <p>
      Игра идёт на встроенной видеокарте: {gpuShort()}. Если в ноутбуке есть вторая, мощная, откройте Параметры Windows → Система → Дисплей → Графика, выберите свой браузер, поставьте «Высокая производительность» и перезапустите браузер.
    </p>
  );
}

/** Показываем, только если игре уже пришлось упростить картинку или видеокарта не работает совсем. */
export default function GpuHint() {
  const [on, setOn] = useState(() => {
    try {
      const k = gpuKind();
      return WIN && localStorage.getItem(KEY) !== "1" && (k === "soft" || (k === "built" && savedLevel() > 2));
    } catch {
      return false;
    }
  });
  if (!on) return null;
  const close = () => {
    setOn(false);
    try {
      localStorage.setItem(KEY, "1");
    } catch {
      /* пусто */
    }
  };
  return (
    <div className="gpu-hint panel" role="note">
      <b>Игру можно сделать плавнее</b>
      <GpuSteps />
      <button className="btn btn-ghost small" onClick={close}>
        Понятно
      </button>
    </div>
  );
}
