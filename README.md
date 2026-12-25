# AME Music

自分の音楽ファイルをブラウザで聴くための Web アプリです。検索やシャッフルなどの処理は Zig と Odin で書いて Wasm にし、Cloudflare Pages で動かしています。

https://ame-music.pages.dev/ （ログインが必要。アカウントの作成には招待コードが要ります）

## できること

- 再生、シャッフル、リピート、再生待ちの編集。OS の「再生中」表示とメディアキーに対応
- 時刻つき歌詞の表示。行を押すとその位置へ移動
- MV の再生
- アーティスト、アルバム、プレイリスト、お気に入り、検索
- アーティスト紹介。文章は Wikipedia、活動開始や出身などは Wikidata から表示するときに取得する
- 音に合わせて動くビジュアライザー（バー、波形、雨）
- 管理画面。曲名、アーティスト名、アルバム名、曲順、発売年、ジャケット、アーティスト写真と紹介を変えられる
- 歌詞がない曲の一覧と歌詞エディタ。再生しながら手で時刻を付けるか、自動で作る
- ライブラリにない曲、アルバム、アーティストの情報を Apple のカタログで補い、同じ画面に並べる
- Subsonic 互換の配信 API。Symfonium や Feishin などの音楽アプリから R2 の曲を再生できる
- 再生履歴とランキング。履歴を他のメンバーに見せるかは各自で選べる
- 名前とパスワード、または GitHub でログイン
- 好きなアーティストや曲に近い曲が続くステーションと、月ごとのプレイリスト（よく聴いた曲、追加した曲）
- デスクトップアプリと Android アプリでは、ライブラリにない曲も自分の曲と同じ一覧で検索、再生、保存できる（再生は Apple Music か Spotify）
- ほかのサービスの曲も検索し、Apple Music、Spotify、YouTube Music、YouTube、SoundCloud で開ける
- スマホの画面に合わせた表示。ブラウザのメニューからホーム画面に追加できる
- Android アプリ。画面を消しても再生が続き、ホーム画面のウィジェットから操作できる
- Linux 用のデスクトップアプリ。Spotify やブラウザで再生中の曲も、同じ画面で表示・操作できる

画面左の帯は CD の帯がモチーフで、再生中のジャケットから取った色に変わります。

### キー操作

| キー | 動作 |
| --- | --- |
| スペース | 再生 / 一時停止 |
| `n` / `p` | 次の曲 / 前の曲 |
| ← / → | 5 秒戻る / 進む |
| `l` | 歌詞を開く / 閉じる |
| `v` | 再生中の画面でビジュアライザーを切り替える |
| `/` | 検索 |
| Esc | MV や再生中の画面を閉じる |

## 構成

| 場所 | 内容 |
| --- | --- |
| `src/zig/search.zig` | 検索、シャッフル、ジャケットの色の抽出、ビジュアライザーの帯域分け |
| `src/odin/player.odin` | 次の曲の決定、時間の表示 |
| `native/` | Linux 用のデスクトップアプリ（Zig、GTK 4、WebKitGTK）。`mpris.zig` がほかのアプリの曲を、`web.zig` がブラウザの Apple Music と Spotify を扱う |
| `extension/` | ブラウザの Apple Music と Spotify をデスクトップアプリから操作する拡張機能 |
| `mobile/` | Android アプリ（Expo）。`modules/ame/` の Kotlin が画面、バックグラウンド再生、ウィジェットを受け持つ |
| `public/` | 画面。ビルド不要の JavaScript と CSS |
| `public/art/` | ジャケット、アーティスト写真、MV の静止画。スクリプトで生成し、リポジトリには入れていない |
| `functions/api/` | API（Pages Functions） |
| `server/lib.js` | セッションや招待コードなど、API の共通処理 |
| `migrations/` | D1 のテーブル定義 |
| `scripts/` | 曲の一覧と画像を作る Python スクリプトと、パスワードの再設定 |

曲、歌詞、動画、曲の一覧（`library.json`）は R2 に、アカウントや履歴は D1 に置きます。`/api/auth/` 以外の API はログインしていないと使えません。

## 開発

必要なもの: Zig 0.17、Odin（dev-2026-08）、Node.js 22.5 以降。曲の一覧を作り直すときは Python 3 と Pillow、MV の静止画には ffmpeg も使います。

```sh
make        # Wasm をビルド（public/wasm/ に出力）
make test   # Zig、Odin、JavaScript のテスト
make deploy # ビルドして Cloudflare Pages に公開
```

`zig` と `odin` に PATH が通っていないときは、場所を渡します。

```sh
make ZIG=/path/to/zig ODIN=/path/to/odin
```

`public/wasm/` と `public/art/` はリポジトリに入れていません。Wasm がないとアプリが動かず、画像がないとジャケットなどが表示されないので、クローンしたものを公開する前に両方を用意してください。

## デスクトップアプリ（Linux）

サイトを専用のウィンドウで開くアプリです。ログインと保存データはブラウザとは別で、曲名の通知とメディアキー（MPRIS）に対応しています。Chimera Linux（musl、Wayland）で確認しています。

必要なもの: Zig 0.17、GTK 4 と WebKitGTK 6.0 の開発用パッケージ（Chimera では `webkitgtk4-devel`）、pkg-config、C コンパイラ。

```sh
make install-app    # ~/.local に入れて、アプリランチャーに登録する
make uninstall-app
```

### ほかのアプリの曲

音楽アプリや、ブラウザの音楽サービス（Apple Music、Spotify、YouTube Music、SoundCloud、Amazon Music、LINE MUSIC）で再生を始めると、AME Music の再生バーに曲名とジャケットが出て、帯の色も変わります。一時停止、曲送り、再生位置の変更ができ、歌詞があれば再生に合わせて流れます。同時に鳴るのは 1 つだけで、片方を再生するともう片方は止まります。

YouTube などほかのサイトの音は拾わず、それが鳴っても AME Music は止まりません。ページの URL を伝えないブラウザ（Chrome など）の曲は、音楽かどうか分からないので拾いません。

検索結果では、自分の曲の続きに、ライブラリにない曲（Apple Music のカタログの曲）が同じ見た目で並びます。押すと、ブラウザで開いている Apple Music（Web 版）が裏で再生します。タブがなければ自動で開きます。お気に入り、プレイリスト、再生待ち、履歴、ランキングでは自分の曲と同じように扱えます。Apple Music にサインインしていないときや曲が見つからないときは、Spotify（Web 版）で探して再生します。どちらも使えなければ試聴になります。先に使うサービスはアカウントの画面で選べます。Zen は 1.28 以降にしてください。それより前は、保護された曲を再生できません。最後まで聴くには Apple Music の加入か Spotify のアカウントが必要です（Spotify の無料プランでは広告が入ります）。ブラウザ版の AME Music では、Apple Music の曲は Apple Music のページで開きます。

使うには、ブラウザ（Zen など、署名のない拡張機能を入れられる Firefox 系）に拡張機能を一度入れます。

1. `about:config` で `xpinstall.signatures.required` を `false` にする。ブラウザ全体で、署名のない拡張機能を入れられるようになる設定です。`true` に戻すと、この拡張機能も使えなくなります
2. AME Music のアカウントの画面で「ブラウザに拡張機能を入れる」を押す
3. ブラウザで Apple Music か Spotify にサインインし、タブを一度クリックする（音を出す許可になります）

拡張機能（`extension/`）が触れるのは music.apple.com と open.spotify.com のページだけで、ログイン情報は読みません。お気に入りと履歴は、「履歴とお気に入りを取り込む」を一度使うまで読みません。デスクトップアプリとは、このパソコンの中（`127.0.0.1:47655`）だけでやりとりします。最新は 3.3 です。前のものを入れた場合は、もう一度「ブラウザに拡張機能を入れる」を押してください。それぞれのページの作りが変わると、直すまで動かなくなることがあります。

イコライザーや音量を変える拡張機能がページの音を横取りすると、保護された曲は `NotSupportedError` で再生できません（オフにしていても起きます）。この拡張機能は、Apple Music のページでは横取りを断ります。そのため、イコライザーは Apple Music では効きません。

再生できないときは、アカウントの画面の「不具合の記録をコピー」で、直前のエラーと接続の状態を確かめられます。

音は元のアプリから出ます。MPRIS に対応した音楽プレーヤーなら、どれでも使えます。VLC や mpv などの動画プレーヤーは、音楽ファイルを再生しているときだけ拾います。

曲の検索は [iTunes Search API](https://performance-partners.apple.com/search-api)、歌詞は [LRCLIB](https://lrclib.net/) を使います。検索した言葉は Apple に、再生中の曲名とアーティスト名は LRCLIB に送られます。

### 履歴とお気に入りを取り込む

アカウントの画面から、ほかのサービスのお気に入り、履歴、好みを AME Music に合わせられます。お気に入りは AME Music のお気に入りに入り、履歴と好みは「最近聴いた曲」、履歴、ステーションに反映されます。履歴と好みは本人だけに見え、ランキングとみんなの履歴には入りません。AME Music で外したお気に入りは、もう一度取り込んでも戻りません。

| 取り込み元 | 内容 |
| --- | --- |
| Apple Music | お気に入りの曲、最近再生した曲、よく聴くアーティスト。ログイン済みのタブから読み、最初の 1 回のあとは 1 日 1 回自動で更新 |
| Spotify | お気に入りの曲。ログイン済みのタブで一覧を読むので、その間はタブを表示しておく |
| Spotify のデータのファイル | 再生履歴とお気に入り。[プライバシー設定](https://www.spotify.com/account/privacy/)で請求したデータの `.json` を選ぶ。ブラウザ版でも使えます |

曲は名前で探し、自分のファイルがあればそれを、なければ Apple Music のカタログの曲を使います。どちらにもない曲は入りません。一度に入る、ファイルのない曲は 1000 曲までです。

### 操作と設定

`F5` で再読み込み、`Ctrl+Q` で終了します。自分のサイトで使うときは、`native/main.zig` の `site` を書き換えるか、環境変数 `AME_MUSIC_URL` で URL を渡します。

## Android アプリ

サイトをアプリの中に表示し、バックグラウンド再生、通知とロック画面の操作、ウィジェットを加えたものです。Apple Music の曲は、アプリの中の Apple Music のページが裏で再生します。アカウントの画面から一度サインインしてください。

サインインや再生がうまくいかないときは、アカウントの画面で Spotify か Apple Music のアプリに切り替えられます。その場合、曲はそのアプリで開きます。「不具合の記録をコピー」を押すと、直前のエラーと機種名、バージョンがクリップボードに入ります（アドレスの `?` より後ろは消します）。

| ウィジェット | 内容 |
| --- | --- |
| 再生中 | 曲の操作とお気に入り。縦に伸ばすと次の曲も並ぶ |
| ミニ | ジャケットと再生ボタン |
| 歌詞 | 歌っている行が曲に合わせて進む |
| すぐ聴く | あなた向け、お気に入り、月ごとのプレイリスト、新着アルバムなどを押すだけで再生 |
| ランキング | 今週みんながよく聴いた曲 |

どれも大きさを変えられ、色は再生中のジャケットに合わせて変わります。

必要なもの: Node.js、podman、Android SDK（場所は `ANDROID_HOME`、なければ `~/Android/Sdk`）。Gradle はコンテナの中で動きます。

```sh
make apk                                # build/ame-music.apk ができる
adb install -r build/ame-music.apk
```

署名の鍵は初回に `~/.config/ame-music-android/` に作ります。なくすと上書きで更新できなくなるので、控えを取ってください。自分のサイトで使うときは `mobile/build.sh -PameSite=https://example.com/` でビルドします。

## 自分の環境で動かす

1. R2 バケットを用意し、曲などのファイルを入れる。
2. D1 を作る。
   ```sh
   npx wrangler d1 create ame-music
   ```
3. `wrangler.toml` の `bucket_name` と `database_id` を自分のものに変える。`[ai]` は歌詞の自動作成に使う Workers AI で、設定は要らない。
4. テーブルを作り、Pages のプロジェクトと招待コードを登録する。
   ```sh
   npx wrangler d1 migrations apply ame-music --remote
   npx wrangler pages project create ame-music --production-branch main
   npx wrangler pages secret put INVITE_CODE --project-name ame-music
   ```
5. 下の手順で `library.json` を作って R2 に置き、`make deploy` で公開する。

招待コードを登録しないと、誰もアカウントを作れません。

### 管理者

アカウントを作ってから、管理者にする人の名前を指定します。ページを開き直すと「管理」が出ます。

```sh
npx wrangler d1 execute ame-music --remote --command "UPDATE users SET admin = 1 WHERE name = '名前'"
```

変更は D1 に差分として保存し、`library.json` は書き換えません。`library.json` を作り直しても変更は残り、曲の削除のほかはいつでも元に戻せます。画像は、アプリ内のジャケット、R2 にある画像、手元のファイルから選べます。選んだ画像は縮小して R2 の `ame-music/art/` に置きます。

### パスワードを忘れたとき

お気に入りや履歴を残したまま、新しいパスワードを付け直します。入力は画面に出ません。

```sh
node scripts/reset_password.mjs 名前
```

### GitHub ログイン（任意）

[OAuth App を作り](https://github.com/settings/applications/new)、Authorization callback URL を `https://<サイト>/api/auth/github` にします。次の 2 つを登録して公開し直すと、ログイン画面にボタンが出ます。

```sh
npx wrangler pages secret put GITHUB_CLIENT_ID --project-name ame-music
npx wrangler pages secret put GITHUB_CLIENT_SECRET --project-name ame-music
```

## 曲の追加と削除

管理画面の「曲を追加」に、MP3、M4A、FLAC、OGG、WAV のファイルをドロップします（1 曲 100 MB まで）。曲名、アーティスト、アルバム、ジャケット、歌詞は、MP3、M4A、FLAC ならファイルから読み取ります。同じ名前の `.lrc` を一緒に選ぶと、その歌詞が付きます。ファイルは R2 の `ame-music/songs/` に、曲の情報は D1 に入ります。`library.json` は書き換えません。

曲の「…」か管理画面の「削除」で、全員の画面から消え、R2 にある曲、歌詞、MV のファイルも消えます。元には戻せません。同じバケットをほかのアプリでも使っているなら、そちらでも再生できなくなります。

管理画面の上に、このバケットの使用量と無料枠 10 GB の残りが出ます。開いている間は 5 秒ごとに数え直します。無料枠はアカウント全体の分なので、ほかのバケットの分は自分で足してください。

### まとめて作り直す

曲の情報をまとめた `music_index.json` から、画像と `library.json` を作ります。

```sh
# MV を追加したときだけ。2 つ目は動画のあるフォルダか URL の前半
python3 scripts/build_posters.py music_index.json videos/

# 3 つ目はアーティスト写真のフォルダ。新しい写真がなければ省略できる
python3 scripts/build_library.py music_index.json library.json artists/

make deploy
npx wrangler r2 object put music-server/library.json --file library.json --content-type application/json --remote
```

`music_index.json` は曲ごとのオブジェクトの配列です。

| 項目 | 内容 |
| --- | --- |
| `path` | 曲のファイル。R2 のキーと同じ（先頭の `/` は無視） |
| `title` `artist` `album` | 曲名など。`artist` は `,` `、` `/` `feat.` で区切ると別々のアーティストになる |
| `duration` | 長さ（秒） |
| `date` | 追加した日時（UNIX 時間のミリ秒）。新しい順の並びに使う |
| `cover.data` | ジャケット画像（Base64） |
| `lrc` `video` `artistImage` | 歌詞、MV、アーティスト写真のファイル。なければ `null` |

## 歌詞を付ける

管理画面の「曲」で「歌詞がない曲」を選ぶと一覧が出ます。曲を押すと歌詞エディタが開きます。

- 手で付ける: 歌詞を貼り付け、再生しながら歌い出しでスペースキーか「時刻を付ける」を押す。Backspace でひとつ戻し、↑↓ で直前の行を 0.1 秒ずらす。間奏は M
- 自動で作る: LRCLIB に時刻つきの歌詞があれば使い、なければ [Workers AI の Whisper](https://developers.cloudflare.com/workers-ai/models/whisper-large-v3-turbo/) が曲を聞き取る。歌詞を先に貼っておくと、その文に時刻だけを付ける
- まとめて付ける: 一覧の「◯曲に自動で付ける」。付けた曲は「自動で歌詞を付けた曲」から確かめられる

聞き取りには間違いやずれが出るので、保存した後に見直してください。Workers AI の無料枠は 1 日 10,000 ニューロンで、およそ 200 分ぶんです。歌詞は R2 の `ame-music/lyrics/` に入り、元の `.lrc` は書き換えません。

## 配信 API

[Subsonic](https://www.subsonic.org/pages/api.jsp) / [OpenSubsonic](https://opensubsonic.netlify.app/) 互換の API が `/rest/` にあります。アカウントの画面で「接続用のキーを作る」を押し、出てきたサーバー、ユーザー名、パスワード（キー）を音楽アプリに入れます。

```sh
curl "https://example.com/rest/search3?apiKey=キー&query=夜&f=json"          # 曲を探す
curl "https://example.com/rest/stream?apiKey=キー&id=曲のid" -o song.mp3    # 曲を受け取る
```

一覧、検索、再生、ジャケット、歌詞、お気に入り、プレイリスト、再生履歴に対応しています。変換はせず、元のファイルをそのまま送ります。Apple Music や Spotify の曲は含みません。

キーを知っている人は、その人として曲を聴き、プレイリストを変えられます。Subsonic のログイン方式ではサーバーが元の文字列を知っている必要があるので、キーは暗号化せずに D1 に置きます。そのためアカウントのパスワードとは別のものにしています。漏れたときは、作り直すか消してください。

## ライセンス

コードは [MIT ライセンス](LICENSE) です。アプリで扱う曲、動画、歌詞、画像は対象外で、権利はそれぞれの権利者にあります。このリポジトリには含めていません。
