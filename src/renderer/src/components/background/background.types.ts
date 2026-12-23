import type { MutableRefObject } from 'react'

/** 动态科技背景实际生效的质量档位（系统减少动效时会被降级） */
export type EffectiveBackgroundQuality = 'high' | 'balanced' | 'eco' | 'off'

/** 支持 Canvas 粒子与鼠标光效的档位 */
export type InteractiveBackgroundQuality = 'high' | 'balanced'

export interface PointerState {
  /** 平滑后的指针坐标（由 InteractiveGlow 插值维护，供其他层读取） */
  x: number
  y: number
  /** 最近一次指针位置 */
  targetX: number
  targetY: number
  /** 指针是否在窗口内（触屏只在按下时有效） */
  active: boolean
  /** 最近一次移动时间（performance.now()） */
  lastMoveAt: number
  /** 归一化移动速度 0~1，用于光晕缩放 */
  velocity: number
  pointerType: string
  initialized: boolean
}

export function createPointerState(): PointerState {
  return {
    x: 0,
    y: 0,
    targetX: 0,
    targetY: 0,
    active: false,
    lastMoveAt: 0,
    velocity: 0,
    pointerType: 'mouse',
    initialized: false
  }
}

export type PointerRef = MutableRefObject<PointerState>

export interface LayerProps {
  pointerRef?: PointerRef
}

export interface QualityProps {
  quality: EffectiveBackgroundQuality
  lowPower: boolean
}