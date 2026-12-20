# 다봄 (Dabom) · 문서뷰어

PDF, 한글(HWP·HWPX), 워드(DOCX), 엑셀(XLSX·XLS·CSV), 텍스트 파일을 열어서 **보고, 확대하고, 글씨를 찾는** 안드로이드 앱.
광고 없음, 인터넷 권한 없음.

<p>
<img src="store/screenshots/01.png" width="180"> <img src="store/screenshots/02.png" width="180"> <img src="store/screenshots/03.png" width="180"> <img src="store/screenshots/04.png" width="180">
</p>

## 구조

- `MainActivity.kt`: 위쪽 막대(제목·찾기)는 안드로이드 뷰, 문서는 WebView 하나. 확대는 WebView 핀치 줌, 글씨 찾기는 `WebView.findAllAsync`라서 모든 형식에서 똑같이 동작.
- 파일은 `WebViewAssetLoader`의 `/doc/` 경로로 앱 안에서만 넘겨줌 (네트워크 없음).
- `assets/viewer/viewer.js`: 파일 내용으로 형식을 판별해서 DOM으로 그림.

| 형식 | 그리는 방법 |
|---|---|
| PDF | PDF.js (캔버스 + 텍스트 레이어, 확대하면 다시 그려 선명하게) |
| HWP 5.0 | hwp.js |
| HWPX | JSZip + 직접 파싱 (문단·글자모양·표·그림) |
| DOCX | Mammoth |
| XLSX / XLS / CSV | SheetJS CE (셀 병합, 시트별 표시) |
| TXT | UTF-8 / EUC-KR 자동 |

## 빌드

```bash
./gradlew assembleDebug          # 테스트용
./gradlew bundleRelease          # 스토어용 AAB (keystore.properties 필요)
```

`keystore.properties`와 `keystore/`는 git에 올리지 않습니다.

## 라이선스

앱 코드는 MIT. 포함된 라이브러리는 각자의 라이선스를 따릅니다 (`app/src/main/assets/viewer/licenses.html`).

[개인정보처리방침](https://sysout-achieve.github.io/dabom-viewer/privacy.html)
