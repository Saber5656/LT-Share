export type AiErrorCode = 'unreadable' | 'authentication' | 'timeout' | 'unavailable' | 'network' | 'invalid_result' | 'budget' | 'cancelled';

export function aiFailureMessage(code?: AiErrorCode): string {
  switch (code) {
    case 'unreadable': return '内容を読み取れませんでした。スライドを大きく撮り直すか、本文を入力してください。';
    case 'authentication': return 'ログインの確認が必要です。手入力でも続けられます。ページを開き直すと下書きは消えます。';
    case 'timeout': return '要約に時間がかかっています。記録は残っています。再試行するか、手入力で続けられます。';
    case 'unavailable': return '要約サーバーを利用できません。記録を残して、手入力で続けられます。';
    case 'network': return '通信できませんでした。接続を確認して再試行してください。記録は残っています。';
    case 'invalid_result': return '投稿文を整えられませんでした。再試行するか、本文を入力してください。';
    case 'budget': return 'ハッシュタグが長いため、要約を入れる余地がありません。タグを短くして再試行してください。';
    case 'cancelled': return '生成を中止しました。記録と入力した本文は残っています。';
    default: return '投稿文を作成できませんでした。記録はそのまま残っています。';
  }
}
