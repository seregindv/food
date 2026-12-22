import { Component } from '@angular/core';

@Component({
  selector: 'app-loading-panel',
  standalone: true,
  host: { class: 'loader-panel flex flex-stretch' },
  templateUrl: './loading-panel.component.html',
})
export class LoadingPanelComponent {
  readonly icons = ['🍳', '🧋', '🥨', '🌯', '🍲', '🥗', '🍗', '🍟', '🍰', '🥪'];
}
