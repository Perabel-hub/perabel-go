# 바둑 서버 자동 배포

이 저장소의 `master` 브랜치에 push하면 기존 CI(빌드, 단위 테스트, NATS 통합 테스트, Docker 빌드)가 성공한 뒤 GCP에 자동 배포합니다. PR과 다른 브랜치에서는 검증만 실행합니다. Actions의 **Run workflow**에서 `master`을 선택해 수동 실행할 수도 있습니다.

## GitHub Secrets

이 저장소의 **Settings → Secrets and variables → Actions**에 기존 backend와 같은 서버 접속 정보를 등록합니다. 조직 Secrets를 사용한다면 이 저장소에도 접근을 허용합니다.

| 이름 | 값 |
| --- | --- |
| `GCP_HOST` | GCP VM의 SSH 주소 |
| `GCP_USER` | VM 로그인 계정 |
| `GCP_SSH_KEY` | 해당 계정에 접속하는 SSH 개인키 |

## 서버 최초 준비

현재 자동 배포는 backend와 게임 서버들이 같은 VM, 같은 로그인 계정의 홈 디렉터리에 있는 구성을 사용합니다.

- `~/backend/docker-compose.yaml`과 `~/backend/.env`를 준비하고, 중앙 NATS를 먼저 실행합니다.
- 게임 저장소의 경로는 GitHub 저장소 이름과 달리 **`~/go-server`**여야 합니다.
- VM에는 Git, Docker Compose v2(`--wait` 지원), `flock`이 필요하며, 로그인 계정이 Docker를 실행할 수 있어야 합니다.
- 공개 저장소는 첫 배포 때 자동 clone합니다. 비공개 저장소는 VM의 GitHub 접근 권한을 먼저 설정한 뒤 아래처럼 clone합니다. 기존 checkout을 사용할 때도 VM에서 `git fetch origin master`이 가능해야 합니다.

서버의 Bash에서 실행하는 예입니다.

```bash
git clone git@github.com:Perabel-hub/perabel-go.git ~/go-server
cd ~/backend
docker compose up -d nats
```

게임별 `.env`는 이 배포 방식에서 사용하지 않습니다. NATS 주소와 토큰은 중앙 `backend/.env` 및 Compose 설정을 사용합니다. 전체 서버 최초 설치는 [backend 배포 안내](https://github.com/Perabel-hub/backend/blob/master/MICROSERVICES.md)를 참고합니다.

## 갱신 범위

검증된 커밋이 여전히 원격 `master`의 최신 커밋인지 확인하고 코드를 갱신합니다. 원격 checkout에 수정한 파일이 있으면 덮어쓰지 않고 실패합니다.

```bash
# 실제 실행은 ~/backend의 기존 Compose 프로젝트에서 이루어집니다.
docker compose up -d --no-build --no-deps --wait --wait-timeout 120 go-server
```

해당 게임 서비스만 교체합니다. frontend, backend, NATS, 다른 게임 컨테이너는 이 배포로 다시 만들지 않습니다. VM의 공통 잠금으로 backend 배포 및 다른 게임 배포와 순서대로 실행합니다. `--wait`는 컨테이너의 상태 검사까지 기다리며 실패하면 해당 게임 로그를 남깁니다.

별도 게임 Compose(`~/go-server/compose.yaml`)는 다른 컴퓨터에서 단독 실행할 때 사용하는 설정입니다. 같은 VM에서 자동 배포와 함께 실행하면 워커가 중복으로 뜰 수 있으므로 운영에서는 중앙 Compose를 사용합니다.

## 비공개 game-core Git 의존성

GitHub Actions의 GAME_CORE_READ_TOKEN Secret에 game-core 저장소 Contents 읽기 권한만 있는 토큰을 등록한다. 이미지는 GitHub Actions에서 만들어 SSH로 VM에 보내며, 자동 배포는 VM에서 빌드하지 않는다. VM에서 직접 빌드할 때만 같은 읽기 전용 토큰을 홈 디렉터리의 ~/.config/perabel/game-core-token (권한 600) 파일에 저장한다. 이때 backend의 scripts/compose-build.sh가 파일 내용을 호스트 GAME_CORE_READ_TOKEN으로 읽고 BuildKit secret으로만 전달한다. 중앙 backend를 먼저 갱신해야 한다. 파일 위치 변경은 GAME_CORE_TOKEN_FILE 환경 변수로 지정할 수 있다. 단독 Compose 실행 시에는 호스트 환경 변수 GAME_CORE_READ_TOKEN을 미리 설정한다 (Bash: GAME_CORE_READ_TOKEN="$(cat ~/.config/perabel/game-core-token)" docker compose up -d --build). 토큰을 Git URL, .env, Docker build argument 또는 저장소에 넣지 않는다.
