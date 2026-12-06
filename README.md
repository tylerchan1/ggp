# 2030 미래교육 대응 대책위원회

고등학교 「교육의 이해」 수행평가용 웹사이트입니다. 학생은 장관 역할을 선택하고 부처 기술 5개 중 2개를 확정합니다. 개인 정책 제안서, 토론, 공동 설계는 종이 학습지로 진행합니다.

## 학생과 교사 사용법

- 교사는 `teacher.html`에서 등록된 이메일과 비밀번호로 로그인합니다. **새 수업 만들기**를 누르고 학생 접속 URL, QR코드 또는 참여 코드를 공유합니다. 같은 화면에서 미배정 학생, 팀별 역할, 기술 확정 여부와 선택 결과를 실시간으로 확인합니다.
- 학생은 링크를 열고 1~6팀 중 하나를 선택한 뒤 이름 또는 별칭을 입력합니다. 코드가 포함된 링크에서는 참여 코드가 자동 입력됩니다. 선택 가능한 장관 카드에서 역할을 선택하고, **임무 확인 및 기술 선택**을 눌러 기술 2개를 확정합니다. 1~4팀은 부처별 한 명씩 배정하며, 5·6팀은 세 부처에 한 명씩 배정한 후 네 번째 학생이 추가 자리에서 부처를 선택할 수 있습니다. 최종 화면을 보며 종이 학습지를 작성합니다.
- 새로고침해도 같은 브라우저와 같은 익명 인증 상태에서 참여를 복원합니다. 공용 기기에서는 **다른 학생으로 참여**를 사용하세요. 다른 학생의 익명 인증을 시작하기 위해 로그아웃하며 기존 기록은 수업에 보존됩니다.
- 잘못 입장하거나 확정한 역할을 바꾸려면 교사가 대상 학생의 **참여 정보 초기화**를 누릅니다. 학생의 기록이 삭제되고 역할이 해제되면 학생이 다시 입장할 수 있습니다.

## Firebase 콘솔 설정

1. [Firebase 콘솔](https://console.firebase.google.com/)에서 `re-edu` 프로젝트를 선택합니다. **프로젝트 설정 → 일반 → 내 앱**의 웹 앱 설정과 `firebase-config.js`의 값이 일치하는지 확인하세요. 이 파일에는 Firebase 웹 앱 공개 설정만 들어갑니다.
2. **Authentication → Sign-in method**에서 **익명**과 **이메일/비밀번호** 제공업체를 활성화합니다. **Authentication → Settings → Authorized domains**에서 `tylerchan1.github.io`를 등록합니다. API 키에 HTTP 리퍼러 제한을 적용했다면 해당 사이트도 허용되어야 합니다.
3. **Authentication → Users**에서 교사의 이메일 계정을 확인합니다. 새 계정이 필요하면 해당 화면에서 생성하고 UID를 복사합니다. **Firestore Database → Data**의 `teachers/{UID}` 문서가 있으면 기존 권한을 그대로 사용합니다. 없으면 문서 ID를 해당 UID로 설정하고 기존 프로젝트에서 사용하는 형식으로 등록하세요. 예를 들어 문자열 필드 `role`에 `teacher`를 설정할 수 있습니다. 이미 등록된 교사라면 문서를 다시 만들 필요가 없습니다.
4. **Firestore Database → Rules**에서 현재 게시된 규칙 전체를 열고 별도로 백업합니다. 저장소의 [firestore.rules](firestore.rules)에서 `BEGIN POLICY2030`과 `END POLICY2030` 사이의 `match /policy2030Sessions/{code}` 블록만 복사해, 현재 규칙의 `match /databases/{database}/documents` 내부에 추가합니다. 기존 `classes`와 `teachers` 규칙, 함수 및 기타 매치는 보존합니다. 현재 규칙이 `/teachers/{uid}` 단건 읽기를 등록된 교사 본인에게 허용하는지도 확인하세요.
5. 기존 규칙에 모든 컬렉션에 적용되는 넓은 허용 규칙이 있는지 확인합니다. Firestore는 여러 매치 중 어느 하나에서 허용하면 접근을 승인하므로, 광범위한 규칙이 새 컬렉션의 제한을 우회하게 내버려 두면 안 됩니다. 현재 콘솔의 규칙을 확인한 뒤에만 병합본을 게시하세요. 저장소의 `firebase.json`과 `firestore.rules`는 에뮬레이터 설정이므로 이 파일을 그대로 프로덕션에 배포하면 안 됩니다.
6. 게시 후 교사 계정으로 시험 수업을 생성합니다. 별도의 브라우저 프로필이나 기기에서 같은 역할을 동시에 선택하고, 5·6팀의 네 번째 배정과 기술 확정·새로고침·초기화를 확인합니다. 기존 RE:EDUCATION 게임에서도 수업 입장과 교사 조회를 확인하세요.

### 데이터와 접근 범위

`policy2030Sessions/{code}`에 수업을, `students/{uid}`에 개인 참여 기록을, `teams/{team}/roles/{role}`에 역할 점유를 저장합니다. 학생은 자신의 참여 기록과 자기 팀의 역할 점유 상태만 조회할 수 있습니다. 역할 문서에는 점유 학생의 Firebase 익명 UID만 있으며 이름과 기술 선택은 개인 참여 문서에 있습니다. 등록 교사는 자신이 생성한 수업만 조회·관리할 수 있습니다. 역할 배정 및 초기화는 참여 문서와 역할 문서를 함께 변경합니다. Firestore 규칙은 두 변경의 일치와 팀별 정원을 검증합니다. 5·6팀의 추가 역할은 같은 경로의 `extra` 문서를 사용합니다.

기존 배포에서 업데이트할 때는 콘솔에서 현재 `match /policy2030Sessions/{code}` 블록만 최신 블록으로 교체하고 게시하세요. 기존 학생 기록과 수업 코드는 계속 사용할 수 있습니다. 추가 자리 규칙을 이미 게시했다면 역할 선택과 임무 브리핑을 위해 규칙을 다시 게시할 필요가 없습니다.

## GitHub Pages

1. 이 커밋을 `tylerchan1/ggp`의 `main`에 반영합니다.
2. 저장소에서 **Settings → Pages**로 이동합니다. **Build and deployment → Source → Deploy from a branch**를 선택한 뒤 **Branch → main → /(root) → Save**를 선택합니다.
3. Pages 배포 작업이 성공하면 아래 주소를 엽니다. 새 수업을 만들고 교사 화면이 생성한 학생 URL로 확인합니다.

| 용도 | 배포 예정 주소 |
| --- | --- |
| 학생 입장 | https://tylerchan1.github.io/ggp/ |
| 교사 관리 | https://tylerchan1.github.io/ggp/teacher.html |

브라우저는 체크인된 정적 파일을 실행합니다. 배포에 별도 빌드 또는 서버가 필요하지 않습니다.

## 로컬 개발과 검증

Node.js 22 이상, Python 3, Java와 Chromium이 필요합니다. Firebase CLI가 요구하는 Java 버전을 사용하세요. 아래 명령은 저장소 루트에서 실행합니다.

```sh
npm ci
npx --yes firebase-tools@15.38.1 emulators:start --project demo-policy2030
```

다른 터미널에서 정적 서버를 실행합니다.

```sh
python3 -m http.server 4173 --bind 127.0.0.1
```

`emulator=1`을 붙인 로컬 학생·교사 URL은 Auth(9099)와 Firestore(8089) 에뮬레이터를 사용합니다. 교사 URL은 `http://127.0.0.1:4173/teacher.html?emulator=1`입니다. 브라우저 테스트는 에뮬레이터에 교사를 자동 등록합니다. 수동 테스트용 로그인은 Auth 에뮬레이터에 이메일 계정을 만든 후 Firestore 에뮬레이터의 `teachers/{UID}` 문서를 추가합니다. 테스트는 `demo-policy2030`의 로컬 Firestore 데이터를 초기화합니다.

```sh
FIRESTORE_EMULATOR_HOST=127.0.0.1:8089 CHROMIUM_BIN=/usr/bin/chromium npm test
```

사이트를 저장소 상위에서 제공하는 경우 `POLICY2030_TEST_URL=http://127.0.0.1:4173/ggp/`도 지정합니다. Playwright에서 관리하는 Chromium을 이미 설치했다면 `CHROMIUM_BIN`을 생략할 수 있습니다.

기술 데이터는 [tokens.js](tokens.js)에 있습니다. 규칙은 각 부처의 기술 인덱스 0–4 중 서로 다른 두 개만 허용하므로 사용 중인 수업의 기술 순서는 유지하세요. 수뭉이 파일은 [assets/roles](assets/roles)에 추가합니다.
