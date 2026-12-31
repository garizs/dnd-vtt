// Типы модели живут в dnd-core/src/mechanic.ts и выходят пакетом. Здесь только ссылка, чтобы cases.ts проверялся на них же.
// Проверка: npx tsc -p docs/rework/spec/model (см. tsconfig.json рядом).
export type * from "@garizs/dnd-core/mechanic";
