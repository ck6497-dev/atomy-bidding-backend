// 국가·판매처 마스터 (요청서 7-2). ERP·취합 파일은 이 순서대로 고정 출력한다.
const rows = `
0001000002|Atomy Canada Inc.|CA|캐나다|미주
0001000003|ATOMY CO.,LTD.|TH|태국|아시아
0001000004|ATOMY JAPAN ASSOCIATED COMPANY|JP|일본|아시아
0001000005|Atomy (Cambodia) CO.Ltd.,|KH|캄보디아|아시아
0001000006|Atomy Malaysia Sdn.Bhd.|MY|말레이시아|아시아
0001000007|ATOMY PH. DIST. TR. INC.|PH|필리핀|아시아
0001000008|Atomy Distrib. Pte. LTD.|SG|싱가포르|아시아
0001000009|ATOMY CO.,LTD.|TW|대만|아시아
0001000010|ATOMY GLOBAL M#XICO S. DE|MX|멕시코|미주
0001000013|Atomy America Inc. (West)|US|미국|미주
0001000020|ATOMY CHINA CO.,LTD(CHINA)|CN|중국|중국
0001000032|PT. Atomy Indonesia Inc|ID|인도네시아|아시아
0001000044|ATOMY OCEANIA PTY LTD|AU|오스트레일리아|오세아니아
0001000045|ATOMY ASIA PACIFIC LIMITED|HK|홍콩|아시아
0001000051|LLC Atomy Rus|RU|러시아|CIS
0001000061|ATOMY ENTERPRISE INDIA PRIVATE LIMI|IN|인도|아시아
0001000073|ATOMY TURKEY KOZMETIK VE SAGLIKLI U|TR|터키|유럽
0001000074|ATOMY COLOMBIA SAS|CO|콜롬비아|미주
0001000083|ATOMY DISTRIBUTION LIMITED#|GB|영국|유럽
0001000091|ATOMY New Zealand Ltd|NZ|뉴질랜드|오세아니아
0001000109|ATOMY KAZAKHSTAN LLP|KZ|카자흐스탄|CIS
0001000120|LLC Atomy Kyrgyzstan|KG|키르기스스탄|CIS
0001000130|FE LLC ATOMY SILK ROAD|UZ|우즈베키스탄|CIS
0001000140|GLOBAL ATOMY MONGOLIA LLC|MN|몽골|아시아
0001000150|Atomy Europe GmbH|DE|독일|유럽
0001000180|Atomy Tijorat LLC|TJ|타지키스탄|CIS
0101224555|T. GLOBO IMPORTA##O E EXPORTA##O LT|BR|브라질|미주
||CL|칠레|미주
||GT|과테말라|미주
||PA|파나마|미주
`.trim().split('\n').map(line => {
  const [seller, sellerName, code, country, region] = line.split('|');
  return { seller, sellerName, code, country, region };
});

export const COUNTRIES = rows;
export const COUNTRY_NAMES = rows.map(r => r.country);
export const REGION_OF = Object.fromEntries(rows.map(r => [r.country, r.region]));

// 업체가 입력하지 않는 고정 행 (ERP·취합 파일 맨 아래)
export const EXTRA_ROWS = [
  { seller: '', sellerName: '', code: '98', country: '부산항 물류센터', region: '기타' },
  { seller: '', sellerName: '', code: '99', country: '관세사', region: '기타' }
];
