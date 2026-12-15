/** 오픈소스 라이선스 화면의 한 줄(목록은 apps/web/licenses.ts가 빌드할 때 만든다) */
export interface LicenseEntry {
  name: string;
  version: string;
  license: string;
  author: string | null;
  url: string | null;
  /** 라이선스 전문. 패키지에 파일이 없으면 빈 문자열 */
  text: string;
}
