import {
  ids,
  stats,
  order,
  restore,
  same,
  moves,
  eligible,
  serialize,
  clock,
  duplicates,
  complete,
  type Video,
} from "./core.ts";
import { listId, read, check, config, assertWritable } from "./youtube.ts";
import { access, findMountPoint, domRead } from "./dom.ts";
import { apply, candidates, type Operation } from "./operations.ts";
import {
  load,
  save,
  clear,
  historyFor,
  defaults,
  options,
  type Settings,
} from "./store.ts";
import {
  el,
  box,
  button,
  field,
  input,
  select,
  line,
  icon,
  hint,
  tooltips,
  pageList,
} from "./ui.ts";
import css from "./panel.css";

const messages: Record<string, [string, string]> = {
  partial: [
    "Не удалось подтвердить полный состав. Обновите данные.",
    "Incomplete playlist. Refresh the data.",
  ],
  changed: [
    "Плейлист изменился. Проверьте новый список.",
    "Playlist changed. Review it again.",
  ],
  verify: [
    "Результат не подтверждён. Проверьте порядок повторно.",
    "Result unconfirmed. Verify the order again.",
  ],
  rejected: [
    "YouTube отклонил запрос. Обновите страницу.",
    "YouTube rejected the request. Reload the page.",
  ],
  limit: [
    "YouTube ограничил запросы. Попробуйте позже.",
    "YouTube is rate limiting requests. Try later.",
  ],
  storage: [
    "Не удалось сохранить данные. Проверьте свободное место.",
    "Unable to save data. Check available storage.",
  ],
  login: [
    "Войдите в YouTube и повторите попытку.",
    "Sign in to YouTube and try again.",
  ],
  stop: ["Остановлено.", "Stopped."],
  manual: [
    "В меню YouTube выберите «Вручную».",
    "Set YouTube’s sort order to Manual.",
  ],
  readonly: [
    "Только просмотр. Редактирование недоступно.",
    "Read only. Editing is unavailable.",
  ],
  offline: [
    "Нет связи с YouTube. Обновите данные.",
    "Could not reach YouTube. Refresh the data.",
  ],
  ordered: [
    "✓ Порядок уже правильный. Изменения не нужны.",
    "✓ Already in order. No changes needed.",
  ],
  noMatches: [
    "Измените диапазон. Подходящих видео нет.",
    "No matches. Change the range.",
  ],
  checking: ["Проверяем плейлист…", "Checking playlist…"],
  sorting: ["Сортируем", "Sorting"],
  retry: ["Повторная сортировка", "Correcting order"],
  drag: ["Перемещаем на странице", "Moving on page"],
  removing: ["Удаляем", "Removing"],
  deleted: ["Удалено", "Deleted"],
  private: ["Приватное", "Private"],
  unavailable: ["Причина неизвестна", "Unavailable"],
  sort: ["Сортировка", "Sort"],
  restore: ["Восстановление", "Restore"],
  duplicates: ["Повторы", "Duplicates"],
  cleanup: ["Недоступные видео", "Unavailable videos"],
};
const ranges = [
  [0, 0],
  [0, 5],
  [0, 15],
  [15, 30],
  [30, 60],
  [60, 0],
];
const logKey = "yt-sort:log";
class Panel {
  host = el("div");
  root = this.host.attachShadow({ mode: "open" });
  card = el("section");
  dialog = el("dialog");
  status = box("notice");
  s: Settings = { ...defaults };
  local = false;
  a: Video[] = [];
  dom = false;
  ready = false;
  busy = false;
  message = "";
  tone = "";
  id: string;
  control = new AbortController();
  goal: string[] | null = null;
  interrupted: Operation | null = null;
  reloadTimer = 0;
  blocked = "";
  lastStage = "";
  didWrite = false;
  started = 0;
  shownDesc = false;
  hideTip = () => {};
  entered = false;
  ru() {
    return (
      this.s.lang === "ru" ||
      (this.s.lang === "auto" &&
        /^ru/i.test(document.documentElement.lang || navigator.language))
    );
  }
  t = (ru: string, en: string) => (this.ru() ? ru : en);
  msg = (key: string) => this.t(...(messages[key] || messages.offline));
  duration = (n: number) => {
    const h = Math.floor(n / 3600),
      m = Math.floor(n / 60) % 60;
    return h
      ? h + this.t(" ч ", " hr ") + m + this.t(" мин", " min")
      : m
        ? m + this.t(" мин", " min")
        : n + this.t(" с", " sec");
  };
  constructor(id: string) {
    this.id = id;
    this.host.className = "sort-playlist-wrapper";
    this.status.setAttribute("role", "status");
    this.status.setAttribute("aria-live", "polite");
    this.dialog.setAttribute("aria-labelledby", "yt-title");
    this.dialog.onclick = (e) => {
      if (e.target === this.dialog) {
        const r = this.dialog.getBoundingClientRect();
        if (
          e.clientX < r.left ||
          e.clientX > r.right ||
          e.clientY < r.top ||
          e.clientY > r.bottom
        )
          this.dialog.close();
      }
    };
    this.root.addEventListener(
      "click",
      (e) => {
        if (!e.isTrusted) e.stopImmediatePropagation();
      },
      true,
    );
    this.root.append(el("style", css), this.card, this.dialog);
    this.hideTip = tooltips(this.root);
    this.theme();
  }
  theme() {
    const app = document.querySelector("ytd-app");
    this.host.toggleAttribute(
      "dark",
      document.documentElement.hasAttribute("dark") ||
        !!app?.hasAttribute("dark") ||
        getComputedStyle(document.documentElement).colorScheme === "dark",
    );
  }
  async start() {
    try {
      Object.assign(this, await load(this.id));
      const result = JSON.parse(
        sessionStorage.getItem("yt-sort:result") || "null",
      );
      if (result?.id === this.id && Date.now() - result.at < 30000) {
        this.message =
          (result.removing
            ? this.t("✓ Удалено и проверено · ", "✓ Removed and verified · ")
            : this.t("✓ Порядок подтверждён · ", "✓ Order verified · ")) +
          result.count;
        this.tone = result.removing ? "removed" : "good";
      }
      sessionStorage.removeItem("yt-sort:result");
    } catch {
      this.message = this.msg("storage");
    }
    if (this.host.isConnected) await this.refresh(false, true);
  }
  dispose() {
    this.control.abort();
    clearTimeout(this.reloadTimer);
    this.dialog.close();
    this.host.remove();
  }
  logs() {
    return sessionStorage.getItem(logKey) || "";
  }
  log(text: string) {
    try {
      sessionStorage.setItem(
        logKey,
        (
          this.logs() +
          "\n" +
          new Date().toLocaleTimeString() +
          " " +
          text
        ).slice(-8000),
      );
    } catch {}
  }
  notify(text: string, tone = "") {
    this.message = text;
    this.tone = tone;
    this.status.textContent = text;
    this.status.className = "notice " + tone;
    if (text) this.log(text);
  }
  persist() {
    clearTimeout(this.reloadTimer);
    save(this.id, this.s, this.local).catch(() =>
      this.notify(this.msg("storage"), "error"),
    );
    this.render();
  }
  async refresh(forceDom = false, initial = false) {
    if (this.busy) return;
    clearTimeout(this.reloadTimer);
    this.busy = true;
    this.ready = false;
    this.control = new AbortController();
    const signal = this.control.signal;
    this.render();
    this.status.textContent = this.msg("checking");
    try {
      if (!forceDom && !config().context)
        await new Promise((ok) => setTimeout(ok, 400));
      check(this.id, signal);
      this.dom = forceDom || !config().context;
      this.a = this.dom
        ? await domRead(this.id, signal, this.s.delay)
        : await read(this.id, signal);
      check(this.id, signal);
      this.ready = true;
      if (this.goal) {
        if (same(ids(this.a), this.goal) && !this.dom) {
          this.notify(
            this.interrupted === "cleanup" || this.interrupted === "duplicates"
              ? this.t("✓ Удаление подтверждено", "✓ Removal verified")
              : this.t("✓ Порядок подтверждён", "✓ Order verified"),
            this.interrupted === "cleanup" || this.interrupted === "duplicates"
              ? "removed"
              : "good",
          );
          this.goal = null;
        } else this.notify(this.msg("verify"), "warn");
      } else if (!initial || !["good", "removed"].includes(this.tone))
        this.notify(
          this.dom
            ? this.t(
                "Резервный режим. Данные со страницы.",
                "Fallback mode. Data from page.",
              )
            : "",
        );
    } catch (e) {
      this.notify(
        this.msg(signal.aborted ? "stop" : (e as Error).message),
        "error",
      );
    } finally {
      this.busy = false;
      this.render();
    }
  }
  show(title: string, ...children: HTMLElement[]) {
    const h = el("h2", title);
    h.id = "yt-title";
    const close = button(
      this.t("Закрыть", "Close"),
      () => this.dialog.close(),
      "icon",
      "close",
    );
    this.dialog.replaceChildren(box("row", h, close), ...children);
    if (!this.dialog.open) this.dialog.showModal();
    this.dialog.scrollTop = 0;
    close.focus();
  }
  footer(...buttons: HTMLButtonElement[]) {
    const f = el("footer");
    f.append(
      button(this.t("Отмена", "Cancel"), () => this.dialog.close()),
      ...buttons,
    );
    return f;
  }
  countUp(target: HTMLElement, total: number) {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const start = performance.now();
    const frame = (now: number) => {
      const p = Math.min(1, Math.max(0, now - start) / 600);
      target.textContent = this.duration(
        Math.round(total * (1 - (1 - p) ** 3)),
      );
      if (p < 1 && target.isConnected) requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }
  rangeLabel() {
    const { min, max } = this.s;
    if (!min && !max) return this.t("Все видео", "All videos");
    return (
      (min && max
        ? min + "–" + max
        : min
          ? this.t("От ", "From ") + min
          : this.t("До ", "Up to ") + max) + this.t(" мин", " min")
    );
  }
  render() {
    const t = this.t,
      s = this.s,
      a = this.a,
      data = stats(a);
    const collapsed = s.mode === "closed",
      full = s.mode === "full";
    const focused =
      this.root.activeElement?.getAttribute("aria-label") ||
      this.root.activeElement?.textContent;
    this.hideTip();
    this.card.replaceChildren();
    this.card.classList.toggle("busy", this.busy);
    // Play the entrance only when fresh data appears, not on every click.
    const enter = this.ready && !this.busy && !this.entered;
    this.card.classList.toggle("enter", enter);
    this.entered = this.ready && !this.busy;
    this.host.lang =
      this.dialog.lang =
      this.card.lang =
        this.ru() ? "ru" : "en";
    const brand = box("brand", icon("logo"), "yt-sort");
    const head = el("header");
    head.append(brand);
    if (!this.busy && !collapsed) {
      head.append(
        button(
          t("Настройки", "Settings"),
          () => this.settings(),
          "icon",
          "settings",
        ),
        button(
          full ? t("Компактно", "Compact") : t("Подробнее", "Expand"),
          () => {
            s.mode = full ? "compact" : "full";
            this.persist();
          },
          "icon",
          "compact",
        ),
      );
    }
    if (!this.busy) {
      if (collapsed && this.ready)
        head.append(el("small", a.length + " · " + this.duration(data.total)));
      const fold = button(
        collapsed ? t("Развернуть", "Open") : t("Свернуть", "Collapse"),
        () => {
          s.mode = collapsed ? "full" : "closed";
          this.persist();
        },
        "icon",
        collapsed ? "down" : "up",
      );
      fold.setAttribute("aria-expanded", String(!collapsed));
      head.append(fold);
    }
    this.card.append(head);
    this.status.textContent = this.message;
    this.status.className = "notice " + this.tone;
    if (this.busy) {
      if (!this.ready) this.card.append(box("skeleton"));
      this.card.append(
        this.status,
        hint(
          button(
            t("Остановить", "Stop"),
            () => {
              this.control.abort();
              this.notify(t("Останавливаем…", "Stopping…"));
            },
            "wide",
          ),
          this.t(
            "Прервать операцию. Уже отправленные изменения могут сохраниться",
            "Cancel the operation. Changes already sent may persist",
          ),
        ),
      );
      return;
    }
    if (collapsed) return;
    const refresh = button(
      t("Обновить данные", "Refresh data"),
      () => this.refresh(),
      "icon",
      "refresh",
    );
    if (!this.ready) {
      this.card.append(
        this.status,
        hint(
          button(
            t("Повторить загрузку", "Retry loading"),
            () => this.refresh(),
            "wide",
          ),
          this.t("Загрузить плейлист ещё раз", "Load the playlist again"),
        ),
      );
      if (!this.dom && !this.goal && !access())
        this.card.append(
          hint(
            button(
              t("Прочитать со страницы", "Read from page"),
              () => this.refresh(true),
              "plain wide",
            ),
            this.t(
              "Взять список из открытой страницы, а не через запрос к YouTube",
              "Use the list shown on the page instead of requesting it",
            ),
          ),
        );
      return;
    }
    if (full) {
      const total = el("strong", this.duration(data.total));
      if (enter) this.countUp(total, data.total);
      const hero = box(
        "hero",
        box(
          "",
          total,
          el(
            "small",
            data.n
              ? t("В среднем ", "Average ") + this.duration(data.avg)
              : t("Нет длительности", "No durations"),
          ),
        ),
        box(
          "",
          el("strong", String(a.length)),
          el("small", t("Видео", "Videos")),
        ),
        button(
          t("Статистика", "Statistics"),
          () => this.statistics(),
          "icon",
          "graph",
        ),
      );
      this.card.append(hero);
    } else
      this.card.append(
        box(
          "row",
          el(
            "small",
            a.length + t(" видео · ", " videos · ") + this.duration(data.total),
          ),
          refresh,
        ),
      );
    this.blocked = access();
    if (!complete(a, null) && a.length) this.blocked = "partial";
    if (!a.length)
      this.card.append(el("p", t("Плейлист пуст", "Empty playlist")));
    else if (this.blocked)
      this.card.append(el("p", this.msg(this.blocked), "muted"));
    else if (a.length === 1)
      this.card.append(
        el(
          "p",
          t("Для сортировки нужно два видео", "Sorting requires two videos"),
        ),
      );
    else {
      const segment = box("segment" + (this.shownDesc ? " reverse" : ""));
      for (const desc of [false, true]) {
        const b = button(
          desc
            ? t("Длинные", "Longest first")
            : t("Короткие", "Shortest first"),
          () => {
            s.desc = desc;
            this.persist();
          },
          "",
          desc ? "desc" : "asc",
        );
        b.setAttribute("aria-pressed", String(desc === s.desc));
        hint(
          b,
          desc
            ? t("Сначала самые длинные видео", "Put the longest videos first")
            : t(
                "Сначала самые короткие видео",
                "Put the shortest videos first",
              ),
        );
        segment.append(b);
      }
      const choices = ranges.map(([min, max], i) => [
        String(i),
        i === 0
          ? t("Все видео", "All videos")
          : (min && max
              ? min + "–" + max
              : min
                ? t("От ", "From ") + min
                : t("До ", "Up to ") + max) + t(" мин", " min"),
      ]);
      const idx = ranges.findIndex(
        ([min, max]) => min === s.min && max === s.max,
      );
      if (idx < 0) choices.push(["-1", this.rangeLabel()]);
      choices.push(["custom", t("Свой диапазон…", "Custom range…")]);
      const range = select(t("Длительность", "Duration"), choices, String(idx));
      range.onchange = () => {
        if (range.value === "custom") {
          range.value = String(idx);
          this.custom();
          return;
        }
        [s.min, s.max] = ranges[Number(range.value)];
        this.persist();
      };
      const rule = options(s);
      const match = a.filter((v) => eligible(v, rule));
      this.card.append(segment, box("range", range));
      // The card is rebuilt on every render: start the thumb on its old side
      // and commit that style, so the CSS transition can run.
      if (this.shownDesc !== s.desc) {
        segment.getBoundingClientRect();
        segment.classList.toggle("reverse", s.desc);
        this.shownDesc = s.desc;
      }
      if (idx !== 0 || !match.length)
        this.card.append(
          el(
            "p",
            match.length
              ? t("Подходит ", "Matches ") +
                  match.length +
                  " / " +
                  a.length +
                  " · " +
                  this.duration(stats(match).total)
              : this.msg("noMatches"),
            "muted",
          ),
        );
      const sort = hint(
        button(
          t("Сортировать", "Sort playlist"),
          () => this.run("sort"),
          "primary wide",
          s.desc ? "desc" : "asc",
        ),
        this.t(
          "Сразу переставить видео по длительности",
          "Reorder videos by duration right away",
        ),
      );
      sort.disabled = this.dom && !match.length;
      this.card.append(sort);
    }
    this.card.append(this.status);
    if (this.goal)
      this.card.append(
        hint(
          button(
            t("Проверить повторно", "Verify again"),
            () => this.refresh(),
            "plain link wide",
          ),
          this.t(
            "Сверить порядок с YouTube",
            "Check the order against YouTube",
          ),
        ),
      );
    if (
      this.goal &&
      !this.blocked &&
      this.interrupted &&
      !["cleanup", "duplicates"].includes(this.interrupted) &&
      same([...this.goal].sort(), ids(a).sort())
    ) {
      this.card.append(
        hint(
          button(
            t("Продолжить", "Resume"),
            async () => {
              const goal = this.goal!,
                op = this.interrupted as "sort" | "restore";
              await this.refresh();
              if (
                this.goal &&
                this.ready &&
                same([...goal].sort(), ids(this.a).sort())
              )
                this.preview(
                  restore(this.a, goal),
                  op,
                  t(
                    "Продолжение прерванной операции",
                    "Resume interrupted operation",
                  ),
                );
            },
            "wide",
          ),
          this.t(
            "Продолжить прерванную операцию",
            "Continue the interrupted operation",
          ),
        ),
      );
    }
    if (this.tone === "good" && !this.blocked)
      this.card.append(
        hint(
          button(
            t("Вернуть прежний порядок", "Undo sort"),
            () => this.history(),
            "plain link wide",
          ),
          this.t(
            "Открыть историю и выбрать сохранённый порядок",
            "Open history and pick a saved order",
          ),
        ),
      );
    if (full) {
      const links = box("row issues");
      for (const op of ["cleanup", "duplicates"] as const) {
        const list = candidates(a, op);
        if (list.length)
          links.append(
            hint(
              button(
                this.msg(op) + " · " + list.length,
                () => this.cleanup(op),
                "plain warn",
              ),
              op === "cleanup"
                ? t(
                    "Просмотреть и удалить недоступные видео",
                    "Review and remove unavailable videos",
                  )
                : t(
                    "Просмотреть и удалить повторы",
                    "Review and remove duplicates",
                  ),
            ),
          );
      }
      if (links.childElementCount) this.card.append(links);
    }
    const tools = box(
      "row tools",
      hint(
        button(
          t("Экспорт", "Export"),
          () => this.exportDialog(),
          "plain",
          "download",
        ),
        this.t(
          "Скачать или скопировать список видео",
          "Download or copy the video list",
        ),
      ),
      hint(
        button(
          t("История", "History"),
          () => this.history(),
          "plain",
          "history",
        ),
        this.t(
          "Посмотреть и вернуть прошлый порядок",
          "View and restore a previous order",
        ),
      ),
    );
    if (full) tools.append(refresh);
    this.card.append(tools);
    if (focused && !this.dialog.open)
      Array.from(this.card.querySelectorAll<HTMLElement>("button,select"))
        .find(
          (b) => (b.getAttribute("aria-label") || b.textContent) === focused,
        )
        ?.focus({ preventScroll: true });
  }

  custom() {
    const t = this.t,
      s = this.s,
      min = input("number", s.min),
      max = input("number", s.max || 60, 1);
    const save = button(
      t("Применить", "Apply"),
      () => {
        max.setCustomValidity(
          min.valueAsNumber > max.valueAsNumber
            ? t("Увеличьте верхнюю границу", "Increase maximum")
            : "",
        );
        if (!min.reportValidity() || !max.reportValidity()) return;
        s.min = min.valueAsNumber;
        s.max = max.valueAsNumber;
        this.dialog.close();
        this.persist();
      },
      "primary",
    );
    this.show(
      t("Свой диапазон", "Custom range"),
      field(t("От, мин", "Min, minutes"), min),
      field(t("До, мин", "Max, minutes"), max),
      this.footer(save),
    );
  }
  settings(s = { ...this.s }) {
    const t = this.t;
    const locale = select(
      t("Язык", "Language"),
      [
        ["auto", t("Автоматически", "Automatic")],
        ["ru", "Русский"],
        ["en", "English"],
      ],
      s.lang,
    );
    const local = input("checkbox", this.local);
    const toggle = (
      key: "reload" | "fixed" | "unknownFixed",
      label: string,
    ) => {
      const c = input("checkbox", s[key]);
      c.onchange = () => (s[key] = c.checked);
      return field(label, c);
    };
    const advanced = el("details"),
      delay = input("number", s.delay, 100, 5000),
      batch = input("number", s.batch, 1, 100);
    advanced.append(
      el("summary", t("Расширенные настройки", "Advanced")),
      field(
        t("Пауза между действиями, мс", "Delay between batches, ms"),
        delay,
      ),
      field(t("Действий в запросе", "Actions per request"), batch),
      el(
        "small",
        t(
          "При неполном списке запись запрещена.",
          "Incomplete lists cannot be modified.",
        ),
      ),
    );
    const diagnostics = el("details");
    diagnostics.append(
      el("summary", t("Диагностика", "Diagnostics")),
      el("pre", this.logs() || "—"),
      hint(
        button(t("Копировать журнал", "Copy log"), () =>
          this.copy(this.logs()),
        ),
        this.t(
          "Скопировать журнал работы расширения",
          "Copy the extension log",
        ),
      ),
    );
    const clearData = hint(
      button(
        t("Удалить локальные данные", "Clear local data"),
        () =>
          this.show(
            t("Очистить данные?", "Clear data?"),
            el(
              "p",
              t(
                "История и настройки всех плейлистов будут удалены.",
                "History and preferences for all lists will be deleted.",
              ),
            ),
            this.footer(
              button(
                t("Удалить", "Delete"),
                async () => {
                  try {
                    await clear();
                  } catch {
                    this.dialog.append(el("p", this.msg("storage"), "error"));
                    return;
                  }
                  this.goal = null;
                  this.s = { ...defaults };
                  this.local = false;
                  sessionStorage.removeItem(logKey);
                  this.message = "";
                  this.tone = "";
                  this.dialog.close();
                  this.render();
                },
                "danger",
              ),
            ),
          ),
        "plain error",
      ),
      this.t(
        "Стереть настройки и историю всех плейлистов",
        "Erase preferences and history for all playlists",
      ),
    );
    const commit = button(
      t("Сохранить", "Save"),
      () => {
        if (!batch.checkValidity() || !delay.checkValidity()) {
          advanced.open = true;
          batch.reportValidity();
          delay.reportValidity();
          return;
        }
        if (locale.value !== this.s.lang) {
          this.message = "";
          this.tone = "";
        }
        this.s = {
          ...s,
          lang: locale.value,
          batch: batch.valueAsNumber,
          delay: delay.valueAsNumber,
        };
        this.local = local.checked;
        this.dialog.close();
        this.persist();
      },
      "primary",
    );
    this.show(
      t("Настройки", "Settings"),
      field(t("Язык", "Language"), locale),
      field(
        t(
          "Настройки только для этого плейлиста",
          "Use playlist-specific preferences",
        ),
        local,
      ),
      toggle(
        "reload",
        t("Обновлять страницу после изменений", "Reload after changes"),
      ),
      toggle(
        "fixed",
        t(
          "Оставить видео вне диапазона на местах",
          "Keep out-of-range videos in place",
        ),
      ),
      toggle(
        "unknownFixed",
        t(
          "Не перемещать видео без длительности и недоступные",
          "Keep unavailable and untimed videos in place",
        ),
      ),
      el(
        "small",
        t(
          "Остальные видео попадают в конец. При равной длительности порядок сохраняется.",
          "Other excluded videos move to the end. Ties retain their order.",
        ),
      ),
      advanced,
      diagnostics,
      clearData,
      this.footer(
        hint(
          button(t("Сбросить", "Reset"), () => this.settings({ ...defaults })),
          this.t("Вернуть настройки по умолчанию", "Restore default settings"),
        ),
        commit,
      ),
    );
  }
  statistics() {
    const t = this.t,
      d = stats(this.a);
    const bars = box("bars");
    d.bins.forEach((n, i) => {
      const label =
        ["< 5", "5–15", "15–30", "30–60", "60+"][i] + t(" мин", " min");
      const p = el("progress");
      p.max = Math.max(1, ...d.bins);
      p.value = n;
      p.setAttribute("aria-label", label);
      bars.append(el("span", label), p, el("span", String(n)));
    });
    const speed = select(
      t("Скорость", "Speed"),
      [1, 1.25, 1.5, 1.75, 2].map((n) => [String(n), n + "×"]),
      "1",
    );
    const time = el("strong", clock(d.total));
    speed.onchange = () =>
      (time.textContent = clock(Math.round(d.total / Number(speed.value))));
    this.show(
      t("Статистика", "Statistics"),
      line(
        t("Известна длительность", "Timed videos"),
        d.n + " / " + this.a.length,
      ),
      bars,
      line(t("Средняя", "Average"), clock(d.avg)),
      line(t("Медиана", "Median"), clock(d.median)),
      line(
        t("Минимум / максимум", "Shortest / longest"),
        d.n ? clock(d.min) + " / " + clock(d.max!) : "—",
      ),
      box("row", field(t("Скорость", "Speed"), speed), time),
    );
  }
  async copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      this.dialog.close();
      this.notify(this.t("✓ Скопировано", "✓ Copied"));
      this.render();
    } catch {
      this.dialog.append(
        el(
          "p",
          this.t("Нет доступа к буферу обмена", "Clipboard unavailable"),
          "error",
        ),
      );
    }
  }
  download(format: string, a = this.a) {
    const file = new Blob([serialize(a, format, this.id)], {
      type:
        (
          {
            csv: "text/csv",
            json: "application/json",
            md: "text/markdown",
          } as Record<string, string>
        )[format] || "text/plain",
    });
    const link = el("a");
    link.href = URL.createObjectURL(file);
    link.download =
      "yt-sort_" +
      this.id +
      "_" +
      new Date().toISOString().slice(0, 10) +
      "." +
      format;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  }
  exportDialog() {
    const t = this.t;
    const format = select(
      t("Формат", "Format"),
      [
        ["csv", "CSV · Excel"],
        ["json", "JSON"],
        ["txt", t("TXT · ссылки", "TXT · links")],
        ["md", "Markdown"],
      ],
      "csv",
    );
    this.show(
      t("Экспорт", "Export"),
      el(
        "p",
        this.a.length +
          t(" видео · текущий снимок", " videos · current snapshot"),
      ),
      field(t("Формат", "Format"), format),
      this.footer(
        hint(
          button(t("Скопировать список", "Copy list"), () =>
            this.copy(serialize(this.a, "copy", this.id)),
          ),
          this.t(
            "Скопировать список видео в буфер обмена",
            "Copy the video list to the clipboard",
          ),
        ),
        hint(
          button(
            t("Скачать", "Download"),
            () => {
              this.download(format.value);
              this.dialog.close();
            },
            "primary",
          ),
          this.t(
            "Сохранить файл в выбранном формате",
            "Save a file in the selected format",
          ),
        ),
      ),
    );
  }
  preview(target: Video[], op: "sort" | "restore", note = "") {
    const t = this.t,
      a = this.a,
      keys = ids(a),
      goal = ids(target);
    if (same(keys, goal)) {
      this.dialog.close();
      this.notify(this.msg("ordered"));
      this.render();
      return;
    }
    const positions = new Map(keys.map((key, i) => [key, i + 1]));
    const changed = target.filter((v, i) => v.key !== keys[i]).length;
    const rows = pageList(
      target,
      (v, i) =>
        line(
          positions.get(v.key) +
            " → " +
            (i + 1) +
            " · " +
            (v.title || v.id || "—"),
          v.seconds === null ? "—" : clock(v.seconds),
        ),
      t("Показать ещё", "Show more"),
    );
    this.show(
      this.msg(op),
      el(
        "p",
        note ||
          this.rangeLabel() +
            " · " +
            (this.s.desc
              ? t("Сначала длинные", "Longest first")
              : t("Сначала короткие", "Shortest first")),
      ),
      line(
        t("Изменят позицию", "Changing position"),
        changed + " / " + a.length,
      ),
      line(
        t("Перемещений", "Moves"),
        this.dom ? "—" : String(moves(keys, goal).length),
      ),
      el(
        "p",
        t(
          "Было → станет. Перед записью сохраним текущий порядок.",
          "Before → after. The current order will be saved first.",
        ),
        "muted",
      ),
      rows,
      this.footer(
        hint(
          button(
            t("Применить", "Apply order"),
            () => this.run(op, target),
            "primary",
          ),
          this.t(
            "Записать этот порядок в плейлист",
            "Save this order to the playlist",
          ),
        ),
      ),
    );
  }
  async history() {
    const t = this.t;
    const entries = await historyFor(this.id).catch(() => null);
    if (!entries) {
      this.notify(this.msg("storage"), "error");
      this.render();
      return;
    }
    if (!this.host.isConnected || this.busy) return;
    const rows = box("scroll");
    for (const entry of entries) {
      const target = restore(this.a, entry.keys);
      const title =
        new Date(entry.at).toLocaleString(this.ru() ? "ru" : "en") +
        " · " +
        entry.keys.length;
      const old = new Set(entry.keys),
        added = this.a.filter((v) => !old.has(v.key)).length,
        missing = old.size - this.a.length + added;
      const b = hint(
        button(t("Вернуть", "Restore"), () =>
          this.preview(
            target,
            "restore",
            t(
              "Новых записей на своих местах — ",
              "New entries kept in place — ",
            ) +
              added +
              t(". Пропущено удалённых — ", ". Missing entries skipped — ") +
              missing,
          ),
        ),
        this.t(
          "Проверить и вернуть этот порядок",
          "Review and restore this order",
        ),
      );
      b.disabled = !!this.blocked || same(ids(target), ids(this.a));
      rows.append(
        el("p", title),
        box(
          "line",
          el("small", this.msg(entry.operation) + " · " + entry.range),
          b,
        ),
      );
    }
    this.show(
      t("История порядка", "Order history"),
      el(
        "p",
        t(
          "До пяти копий за 30 дней. Удалённые записи не восстанавливаются.",
          "Up to five snapshots for 30 days. Deleted entries cannot be restored.",
        ),
        "muted",
      ),
      entries.length
        ? rows
        : el("p", t("Здесь появятся резервные копии", "No snapshots yet")),
    );
  }
  cleanup(op: "cleanup" | "duplicates") {
    const t = this.t,
      dup = op === "duplicates",
      list = candidates(this.a, op),
      selected = new Set<string>();
    const positions = new Map(this.a.map((v, i) => [v.key, i + 1]));
    const remove = button(
      "",
      () =>
        this.run(
          op,
          this.a.filter((v) => !selected.has(v.key)),
        ),
      "danger",
    );
    const available = !this.blocked && !this.dom;
    const update = () => {
      remove.textContent =
        t("Удалить ", "Remove ") + selected.size + " / " + list.length;
      remove.disabled = !available || !selected.size;
    };
    const rows = box("scroll");
    const render = () => {
      rows.replaceChildren(
        pageList(
          list,
          (v) => {
            const check = input("checkbox", selected.has(v.key));
            check.disabled = !available;
            check.onchange = () => {
              if (check.checked) selected.add(v.key);
              else selected.delete(v.key);
              if (
                dup &&
                list
                  .filter((x) => x.id === v.id)
                  .every((x) => selected.has(x.key))
              ) {
                check.checked = false;
                selected.delete(v.key);
              }
              update();
            };
            const label = el("label"),
              title = el(
                "span",
                "#" + positions.get(v.key) + " " + (v.title || v.id || "—"),
              );
            title.append(el("small", dup ? v.id : this.msg(v.reason)));
            label.append(check, title);
            return label;
          },
          t("Показать ещё", "Show more"),
        ),
      );
      update();
    };
    render();
    const actions = box("row");
    if (available) {
      if (dup)
        for (const last of [false, true])
          actions.append(
            hint(
              button(
                last
                  ? t("Оставить последние", "Keep last")
                  : t("Оставить первые", "Keep first"),
                () => {
                  selected.clear();
                  const seen = new Set<string>();
                  for (const v of last ? [...list].reverse() : list) {
                    if (seen.has(v.id)) selected.add(v.key);
                    seen.add(v.id);
                  }
                  render();
                },
              ),
              last
                ? t(
                    "Отметить все повторы, кроме последнего",
                    "Select all copies except the last",
                  )
                : t(
                    "Отметить все повторы, кроме первого",
                    "Select all copies except the first",
                  ),
            ),
          );
      else
        actions.append(
          hint(
            button(t("Выбрать удалённые", "Select deleted"), () => {
              selected.clear();
              for (const v of list)
                if (v.reason === "deleted") selected.add(v.key);
              render();
            }),
            this.t(
              "Отметить видео, удалённые с YouTube",
              "Select videos deleted from YouTube",
            ),
          ),
        );
    }
    this.show(
      this.msg(op),
      el(
        "p",
        available
          ? t(
              "Удаление из плейлиста необратимо. Проверьте выбранные записи.",
              "Removal from this playlist cannot be undone. Review your selection.",
            )
          : this.dom
            ? t(
                "Очистка требует соединения с YouTube",
                "Connect to YouTube to remove videos",
              )
            : this.msg("readonly"),
        "warn",
      ),
      actions,
      rows,
      hint(
        button(
          t("Сохранить список", "Save list"),
          () => this.download("json", list),
          "plain link",
        ),
        this.t("Скачать эти записи в JSON", "Download these entries as JSON"),
      ),
      this.footer(remove),
    );
  }

  tick = (stage: string, n = 0, total = 0) => {
    if (["sorting", "retry", "removing", "drag"].includes(stage))
      this.didWrite = true;
    const text = this.msg(stage);
    if (this.lastStage !== stage) {
      this.started = Date.now();
      this.log(text);
      this.lastStage = stage;
    }
    this.status.replaceChildren(
      el("span", text + (total ? " · " + n + " / " + total : "")),
    );
    const progress = el("progress");
    progress.setAttribute("aria-label", text);
    if (total) {
      progress.max = total;
      progress.value = n;
    }
    this.status.append(progress);
    const elapsed = Date.now() - this.started;
    if (n > 0 && n < total && elapsed > 3000 && stage !== "drag")
      this.status.append(
        el(
          "small",
          "≈ " +
            this.duration(Math.round(((elapsed / 1000) * (total - n)) / n)),
        ),
      );
  };
  async run(...[op, target]: ["sort"] | [Operation, Video[]]) {
    if (this.busy || !this.ready || !this.host.isConnected) return;
    this.dialog.close();
    clearTimeout(this.reloadTimer);
    this.busy = true;
    this.tone = "";
    this.lastStage = "";
    this.didWrite = false;
    this.goal = null;
    this.interrupted = op;
    this.control = new AbortController();
    const signal = this.control.signal;
    this.render();
    const t = this.t,
      removing = op === "cleanup" || op === "duplicates";
    const details =
      this.rangeLabel() +
      " · " +
      (this.s.desc
        ? t("Длинные", "Longest first")
        : t("Короткие", "Shortest first"));
    try {
      this.tick("checking");
      const live = this.dom
        ? await domRead(this.id, signal, this.s.delay)
        : await read(this.id, signal);
      check(this.id, signal);
      // Only a direct sort has no previously reviewed target.
      if (!target) {
        assertWritable(live);
        this.a = live;
        const rule = options(this.s);
        if (!live.some((v) => eligible(v, rule))) {
          this.notify(this.msg("noMatches"));
          return;
        }
        target = order(live, rule);
        if (same(ids(live), ids(target))) {
          this.notify(this.msg("ordered"));
          return;
        }
      }
      this.goal = ids(target);
      const before = this.a.length;
      const result = await apply(
        this.id,
        signal,
        this.s,
        op,
        this.a,
        live,
        target,
        this.dom,
        details,
        this.tick,
      );
      check(this.id, signal);
      this.a = result;
      this.goal = null;
      const text = removing
        ? t("✓ Удалено и проверено · ", "✓ Removed and verified · ") +
          (before - result.length)
        : t("✓ Порядок подтверждён · ", "✓ Order verified · ") + result.length;
      this.notify(text, removing ? "removed" : "good");
      if (this.s.reload) {
        this.reloadTimer = window.setTimeout(() => {
          if (
            panel !== this ||
            listId() !== this.id ||
            this.busy ||
            this.dialog.open ||
            this.message !== text
          )
            return;
          sessionStorage.setItem(
            "yt-sort:result",
            JSON.stringify({
              id: this.id,
              count: removing ? before - result.length : result.length,
              at: Date.now(),
              removing,
            }),
          );
          location.reload();
        }, 2600);
      }
    } catch (e) {
      const key = signal.aborted ? "stop" : (e as Error).message;
      const maybeChanged = this.didWrite || key === "verify";
      this.notify(
        this.msg(key) +
          (maybeChanged
            ? t(" Возможны частичные изменения.", " Changes may be partial.")
            : ""),
        "error",
      );
      this.log(key);
      if (key === "verify" && !this.dom) this.ready = false;
      if (!maybeChanged) this.goal = null;
      if (
        !signal.aborted &&
        !this.dom &&
        !["verify", "limit", "storage", "login"].includes(key)
      ) {
        try {
          this.a = await read(this.id, signal, removing);
        } catch {
          this.ready = false;
        }
      }
    } finally {
      this.busy = false;
      this.render();
    }
  }
}
let panel: Panel | undefined;
function mount() {
  const id = listId();
  if (panel && panel.id !== id) {
    panel.dispose();
    panel = undefined;
  }
  if (!id) return;
  if (panel?.host.isConnected) {
    panel.theme();
    if (
      !panel.busy &&
      panel.ready &&
      panel.blocked !== "partial" &&
      panel.blocked !== access() &&
      !panel.dialog.open
    )
      panel.render();
    return;
  }
  const slot = findMountPoint();
  if (!slot?.el) return;
  if (!panel && document.querySelector(".sort-playlist-wrapper")) return;
  const existing = !!panel;
  panel ??= new Panel(id);
  if (slot.mode === "append") slot.el.append(panel.host);
  else slot.el.after(panel.host);
  if (!existing) void panel.start();
}
if (!("__ytSortLoaded" in window)) {
  Object.assign(window, { __ytSortLoaded: true });
  mount();
  const schedule = () => setTimeout(mount, 80);
  document.addEventListener("yt-navigate-finish", schedule);
  window.addEventListener("popstate", schedule);
  window.addEventListener("pagehide", () => panel?.control.abort());
  new MutationObserver(() => panel?.theme()).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["dark"],
  });
  setInterval(() => {
    if (panel || listId()) mount();
  }, 1400);
}
