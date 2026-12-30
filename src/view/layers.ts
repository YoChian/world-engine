export const legends = {
  relief: {
    name: '地形',
    unit: '海拔 · m',
    max: 1800,
    colors: [
      '#789f75',
      '#507f56',
      '#49734f',
      '#708457',
      '#9a965e',
      '#ad9969',
      '#ad926e',
      '#a28b75',
      '#aba19a',
      '#d8d6c9',
      '#fffef7',
    ],
  },
  rain: {
    name: '降水',
    unit: '年降水 · mm',
    max: 3200,
    colors: ['#c28853', '#d5cf94', '#82c59c', '#399f9f', '#187898', '#31548d', '#423977'],
  },
  rock: {
    name: '岩性',
    unit: '相对抗蚀性',
    max: 3,
    colors: ['#ffe1a0', '#eca464', '#c17455', '#8d5653', '#574c5f', '#39344a'],
  },
  water: {
    name: '汇流',
    unit: '流量 · m³/s',
    max: 10,
    colors: ['#24434d', '#29596b', '#247c96', '#28adc8', '#67e3eb', '#dbfffc'],
  },
  erosion: {
    name: '侵蚀',
    unit: '累计基岩侵蚀 · m',
    max: 400,
    colors: ['#374552', '#81565a', '#b55742', '#e78347', '#ffc171', '#ffedbd'],
  },
  deposit: {
    name: '沉积',
    unit: '沉积层厚度 · m',
    max: 150,
    colors: ['#283e4d', '#4f7175', '#90a374', '#d2bd70', '#f6cd80', '#fff7d6'],
  },
}
export type Layer = keyof typeof legends
export { YEAR } from '../engine/fields.ts'
export const SEA = '#0b2638'
export const riverThreshold = 0.43 // m³/s for a full-intensity line on the relief layer
