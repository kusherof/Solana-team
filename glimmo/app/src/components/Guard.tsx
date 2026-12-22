// Если что-то сломалось, игрок видит понятное окно, а не пустой экран.
import { Component, ReactNode } from "react";

/** Сайт обновился, пока вкладка была открыта: старых файлов уже нет, поэтому один раз перечитываем страницу сами. */
export function watchUpdates() {
  window.addEventListener("vite:preloadError", (e) => {
    try {
      const was = Number(sessionStorage.getItem("glimmo-reload") || 0);
      if (Date.now() - was < 60_000) return; // уже пробовали: пусть покажется окно
      sessionStorage.setItem("glimmo-reload", String(Date.now()));
    } catch {
      return;
    }
    e.preventDefault();
    location.reload();
  });
}

export default class Guard extends Component<{ children: ReactNode }, { broken: boolean }> {
  state = { broken: false };
  static getDerivedStateFromError() {
    return { broken: true };
  }
  /** Возврат домой: если сломался один раздел, остальная игра откроется. */
  private home = () => {
    try {
      localStorage.setItem("glimmo-view", "home");
    } catch {
      /* пусто */
    }
    location.reload();
  };
  render() {
    if (!this.state.broken) return this.props.children;
    return (
      <main className="view">
        <div className="panel hero">
          <h2>Что-то пошло не так</h2>
          <p>Питомцы и прогресс на месте. Обновите страницу, и игра продолжится.</p>
          <div className="row">
            <button className="btn btn-play" onClick={() => location.reload()}>
              Обновить
            </button>
            <button className="btn btn-ghost" onClick={this.home}>
              Домой
            </button>
          </div>
        </div>
      </main>
    );
  }
}
