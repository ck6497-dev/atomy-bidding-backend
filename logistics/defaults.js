// 업체별 기본 입력 국가 (요청서 7-6, 현재 시트 기준). 업체 이름에 키워드가 들어 있으면 적용한다.
const DEFAULTS = [
  { match: ['고려', 'kctc'], countries: ['미국', '일본', '콜롬비아', '러시아', '홍콩', '터키', '독일', '영국'] },
  { match: ['도성', 'dosung'], countries: ['캄보디아', '필리핀', '말레이시아', '태국', '인도네시아'] },
  { match: ['로릭', 'rohlig'], countries: ['캐나다', '대만', '싱가포르', '브라질', '오스트레일리아', '필리핀', '터키', '독일', '영국', '인도', '키르기스스탄'] },
  { match: ['서중', 'sjl'], countries: ['몽골', '카자흐스탄', '키르기스스탄'] },
  { match: ['씨제이', 'cj'], countries: ['멕시코', '캐나다'] },
  { match: ['디맥스', 'dimax'], countries: ['키르기스스탄'] },
  { match: ['아이온', 'aion'], countries: ['뉴질랜드'] },
  { match: ['유니코', 'unico'], countries: ['우즈베키스탄', '카자흐스탄', '키르기스스탄'] },
  { match: ['판토스', 'pantos'], exclude: ['부산'], countries: ['중국'] },
  { match: ['제이월드', 'jworld', '로드스타', 'lodestar', '예일', 'yale'], countries: ['인도'] }
];

export function defaultCountries(vendorName) {
  const name = String(vendorName).toLowerCase().replace(/[\s()-]/g, '');
  const found = DEFAULTS.find(d => d.match.some(k => name.includes(k)) && !d.exclude?.some(k => name.includes(k)));
  return found ? found.countries : [];
}
