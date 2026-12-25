import Component from '../core/Component.js';
export default class StarRating extends Component {
  render() { const n = this.props.value || 0; return `<span class="stars">${'<i class="fa-solid fa-star" aria-hidden="true"></i>'.repeat(n)}${'<i class="fa-regular fa-star" aria-hidden="true"></i>'.repeat(Math.max(0, 5 - n))}</span>`; }
}
