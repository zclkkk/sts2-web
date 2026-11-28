import { imageUrl } from '../assets';
import { playOneShot } from '../audio';
import { hsvFilter } from '../filters';
import { loc } from '../i18n';
import type { MenuSubmenu } from '../store';
import { BackButton } from './buttons';
import { popMenu, pushMenu } from './menu';
import { RichText } from './richtext';
import './modes.css';

// singleplayer_submenu.tscn keeps all five portraits in this order when Dread is revealed.
const choices: { id: string; screen?: MenuSubmenu; hsv: [number, number, number] }[] = [
  { id: 'standard', screen: 'charselect', hsv: [0, .8, .8] },
  { id: 'daily', hsv: [.48, .8, .7] },
  { id: 'blitz', screen: 'blitz', hsv: [.24, 1, .7] },
  { id: 'dread', screen: 'dread', hsv: [.75, 1, .65] },
  { id: 'custom', hsv: [.93, 1.2, .65] },
];
const art = (name: string) => imageUrl('images/ui/main_menu/' + name + '.png') ?? '';

export function SingleplayerSubmenu() {
  return <div class="sp-submenu"><div class="sp-portraits">
    {choices.map(({ id, screen, hsv }) => <button type="button" key={id} data-mode={id} class="sp-mode"
      disabled={!screen} onPointerEnter={() => screen && playOneShot('event:/sfx/ui/clicks/ui_hover')}
      onClick={() => { if (screen) { playOneShot('event:/sfx/ui/clicks/ui_click'); pushMenu(screen); } }}>
      <img class="sp-panel" src={imageUrl('images/packed/common_ui/submenu_panel.png') ?? ''} style={{ filter: hsvFilter(hsv[0], screen ? hsv[1] : 0, hsv[2]) }} />
      <strong>{loc('main_menu_ui', id.toUpperCase() + '.title')}</strong>
      <span class="sp-art"><img src={art('submenu_' + id)} />{!screen && <img class="sp-lock" src={art('submenu_locked')} />}<img class="sp-frame" src={art('submenu_portrait_frame')} /></span>
      <span class="sp-desc"><RichText text={loc('main_menu_ui', id.toUpperCase() + '.description')} /></span>
    </button>)}
  </div><BackButton enabled onClick={popMenu} /></div>;
}
