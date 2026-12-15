/** Russian names and one-line descriptions of the six project kinds: all the SDK's kind info speaks in Russian (not a shipped UI language). */
export const kind = {
  design: { name: 'Холст', new: 'Новый холст', blurb: 'Артборды, стикеры и фигуры на бесконечном холсте для интерфейсов и сценариев.' },
  slides: { name: 'Слайды', new: 'Новые слайды', blurb: 'Слайды нужного размера, готовые к показу.' },
  'design-system': { name: 'Дизайн-система', new: 'Новая дизайн-система', blurb: 'Цвета, шрифты, компоненты и фирменные материалы для холстов и слайдов.' },
  dashboard: { name: 'Дашборд', new: 'Новый дашборд', blurb: 'Живая страница с данными, диаграммами и таблицами.' },
  docs: { name: 'Документ', new: 'Новый документ', blurb: 'Текст в Markdown со страницами, комментариями и экспортом.' },
  motion: { name: 'Анимация', new: 'Новая анимация', blurb: 'Анимированный ролик из сцен с таймингом и экспортом в видео.' },
} as const;
