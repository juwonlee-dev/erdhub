import { expect, test } from '@playwright/test';
import { openEmptyEditor } from './helpers';

test('엔티티 생성 → 컬럼 입력 → 관계 → 실행 취소', async ({ page }) => {
  await openEmptyEditor(page);
  const k = page.keyboard;

  const addEntity = async (x: number, y: number, name: string, pName: string) => {
    await k.press('n');
    await page.mouse.click(x, y);
    await expect(page.getByLabel('엔티티 논리명')).toBeFocused();
    await k.type(name);
    await k.press('Tab');
    await k.type(pName);
    await k.press('Enter');
  };

  await addEntity(250, 200, '회원', 'member');
  const member = page.getByTestId('entity-member');
  await expect(member).toContainText('회원');

  // PK 추가 → 셀 이동(Enter/Tab)과 자동완성
  await page.getByRole('button', { name: 'PK 추가' }).click();
  await k.type('회원ID');
  await k.press('Enter');
  await k.type('member_id');
  await k.press('Tab');
  await k.type('ID');
  await k.press('Tab');
  await k.type('BIGI');
  await k.press('ArrowDown');
  await k.press('Enter'); // BIGINT 선택 → 다음 행(새 컬럼)으로
  await k.type('이메일');
  await k.press('Tab');
  await k.type('email');
  await k.press('Tab'); // 확정하고 다음 칸으로
  await k.press('Escape'); // 편집 종료(빈 칸은 그대로)
  await expect(member).toContainText('member_id');
  await expect(member).toContainText('BIGINT');
  await expect(member).toContainText('email');

  await page.mouse.click(700, 650);
  await addEntity(700, 300, '주문', 'orders');
  const orders = page.getByTestId('entity-orders');
  await expect(orders).toBeVisible();

  // 관계: 2 = 0 또는 N, 부모 → 자식 → 비식별
  await page.mouse.click(700, 650);
  await k.press('2');
  await member.locator('.entity-head').click();
  await orders.locator('.entity-head').click();
  await page.getByRole('button', { name: /비식별 관계/ }).click();
  await expect(page.locator('.rel')).toHaveCount(1);
  await expect(orders).toContainText('member_id'); // FK 컬럼이 자식에 생긴다

  // 실행 취소 → 관계와 FK가 사라지고, 다시 실행 → 돌아온다
  await page.mouse.click(700, 650);
  await k.press('Control+z');
  await expect(page.locator('.rel')).toHaveCount(0);
  await expect(orders).not.toContainText('member_id');
  await k.press('Control+Shift+z');
  await expect(page.locator('.rel')).toHaveCount(1);

  // 새로고침해도 브라우저 저장소에 남아 있다.
  // IndexedDB 기록은 비동기라 바로 새로고침하면 커밋 전에 취소될 수 있어 잠깐 기다린다
  await page.waitForTimeout(300);
  await page.reload();
  await expect(page.getByTestId('entity-orders')).toContainText('member_id');
  await expect(page.locator('.rel')).toHaveCount(1);
});

test('복사·붙여넣기와 삭제 후 되돌리기', async ({ page }) => {
  await openEmptyEditor(page);
  const k = page.keyboard;
  await k.press('n');
  await page.mouse.click(300, 200);
  await k.type('상품');
  await k.press('Enter');
  await page.mouse.click(700, 650);

  await k.press('Control+a');
  await k.press('Control+c');
  await page.mouse.move(500, 450);
  await k.press('Control+v');
  await expect(page.locator('.entity')).toHaveCount(2);

  await k.press('Delete');
  await expect(page.locator('.entity')).toHaveCount(1);
  await page.locator('.toast-action').click();
  await expect(page.locator('.entity')).toHaveCount(2);
});
