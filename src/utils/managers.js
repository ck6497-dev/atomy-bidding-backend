// 노선 담당자: DB의 routes.manager 한 칸에 "김OO, 이OO" 형태로 여러 명을 저장한다.

// DB 컬럼 크기 (server.js: manager VARCHAR(100))
export const MANAGER_MAX_LENGTH = 100;

// 저장된 문자열 → 이름 목록 (쉼표 · 슬래시 · 세미콜론 · 줄바꿈 구분, 중복 제거)
export function parseManagers(value) {
  if (!value) return [];
  const names = String(value)
    .split(/[,;\/\n，]+/)
    .map(name => name.trim())
    .filter(Boolean);
  return [...new Set(names)];
}

// 이름 목록 또는 문자열 → 저장·표시용 문자열
export function formatManagers(value) {
  const names = Array.isArray(value) ? value.flatMap(parseManagers) : parseManagers(value);
  return [...new Set(names)].join(', ');
}

// 전체 노선에 등록된 담당자 이름 (가나다순)
export function collectManagers(routes) {
  return [...new Set(routes.flatMap(r => parseManagers(r.manager)))].sort((a, b) => a.localeCompare(b));
}
