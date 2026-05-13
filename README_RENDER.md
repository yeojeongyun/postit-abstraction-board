# 포스트잇 추상화 보드 Render 배포 안내

## 실행 정보

- Runtime: Node.js
- Start command: `node server.js`
- Port: Render가 제공하는 `PORT` 환경 변수를 자동 사용합니다.

## Render 배포 방법

1. 이 `postit-grouper` 폴더를 GitHub 저장소에 올립니다.
2. Render에서 `New +` → `Web Service`를 선택합니다.
3. GitHub 저장소를 연결합니다.
4. 설정값을 아래처럼 둡니다.

```text
Name: postit-abstraction-board
Environment: Node
Build Command: 비워두기 또는 npm install
Start Command: node server.js
Plan: Free
```

5. `Create Web Service`를 누릅니다.
6. 배포가 완료되면 `https://...onrender.com` 주소가 생깁니다.

## 참고

- 무료 Render 서버는 한동안 접속이 없으면 잠들 수 있습니다.
- 수업 전에는 링크를 미리 한 번 열어 서버를 깨워 두는 것이 좋습니다.
- 현재 데이터는 서버 메모리에 저장되므로 서버가 재시작되면 초기화됩니다.
