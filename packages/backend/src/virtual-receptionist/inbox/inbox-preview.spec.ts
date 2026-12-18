import { previewOf } from './receptionist-inbox.service';

describe('the last message in the conversations list', () => {
  it("shows the assistant's answer without Markdown marks", () => {
    expect(previewOf({ role: 'assistant', content: 'Horario:\n- **Lunes a viernes:** 09:00' })).toBe('Horario:\n• Lunes a viernes: 09:00');
  });
  it("keeps the client's words as written, up to 160 characters", () => {
    expect(previewOf({ role: 'user', content: '**hola**' })).toBe('**hola**');
    expect(previewOf({ role: 'user', content: 'a'.repeat(300) })).toHaveLength(160);
  });
});
