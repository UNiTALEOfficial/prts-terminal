#!/usr/bin/env python3
"""从 renderer/assets/logo.png 合成 prts.ico（窗口 / 任务栏 / 快捷方式图标），
顺便重出托盘用的 tray.png / tray16.png。

    python tools/make-ico.py            # 写回根目录的 prts.ico + renderer/assets/tray*.png
    python tools/make-ico.py out.ico    # 只写 ico 到别处（不碰托盘资源）

3.7.6 之前那版是「近黑的方底 + 一圈琥珀细边、徽记只占 75%」，放到深色任务栏上
几乎糊成一块黑方块 —— 实际画出来只有 20 像素，金色三角细得看不出来。现在改成
圆角深底 + 金色描边、徽记占 91%，16 / 20 / 24 这几档再单独放大徽记、加粗描边，
保证任务栏那么小的尺寸也能一眼认出是罗德岛。

托盘（右下角通知区域）另用一套：那里没有按钮底衬、尺寸更小，垫一层深底反而
只剩个黑框，所以改成「徽记 + 一圈深色描边」，透明背景，深浅任务栏上都立得住。

Windows 认的是「哪一档最接近就用哪一档」，所以十档都要有；只给 256 会被
系统缩放到 32，边缘全糊。
"""
import os
import sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'renderer', 'assets', 'logo.png')
OUT = os.path.join(ROOT, 'prts.ico')

SIZES = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256]
PLATE = (18, 19, 23, 255)      # 底板：比纯黑亮一点，压在深色任务栏上也有轮廓
RIM = (214, 170, 34, 255)      # 描边：取自 logo 的金色
HALO = (10, 11, 13, 235)       # 托盘用的深色描边（半透明，压在浅色任务栏上也不突兀）


def profile(size):
    """越小越挤：徽记占比更大、描边更粗，不然小尺寸全糊。"""
    if size <= 20:
        return dict(frac=0.99, radius_f=0.24, rim_f=0.075)
    if size <= 24:
        return dict(frac=0.97, radius_f=0.23, rim_f=0.065)
    if size <= 32:
        return dict(frac=0.95, radius_f=0.22, rim_f=0.055)
    if size <= 48:
        return dict(frac=0.93, radius_f=0.215, rim_f=0.042)
    return dict(frac=0.91, radius_f=0.21, rim_f=0.032)


def build(mark, size, frac, radius_f, rim_f, plate=PLATE, rim=RIM):
    """size×size 的 RGBA 图标：圆角深底板 + 金色描边 + 居中的徽记。"""
    S = size * 12 if size <= 24 else size * 8      # 超采样；小尺寸多来一点
    c = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(c)
    r = int(round(S * radius_f))
    d.rounded_rectangle([0, 0, S - 1, S - 1], radius=r, fill=plate)
    w = max(1, int(round(S * rim_f)))
    inset = w / 2
    d.rounded_rectangle([inset, inset, S - 1 - inset, S - 1 - inset],
                        radius=max(1, r - int(inset)), outline=rim, width=w)
    inner = int(round(S * frac))
    m = mark.copy()
    m.thumbnail((inner, inner), Image.LANCZOS)
    c.alpha_composite(m, ((S - m.width) // 2, (S - m.height) // 2))
    return c.resize((size, size), Image.LANCZOS)


def build_tray(mark, size, frac, halo_px):
    """托盘图标：只有徽记 + 一圈深色描边，透明背景（垫底板在那一格里只剩个黑框）。"""
    S = size * 12
    layer = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    inner = int(S * frac)
    m = mark.copy()
    m.thumbnail((inner, inner), Image.LANCZOS)
    layer.alpha_composite(m, ((S - m.width) // 2, (S - m.height) // 2))
    a = layer.split()[3]
    grown = a.filter(ImageFilter.MaxFilter(halo_px * 2 + 1))
    # 只留「外扩出来的一圈」，徽记本身不加深色
    ring = Image.fromarray(
        (np.array(grown).astype(int) - np.array(a).astype(int)).clip(0, 255).astype('uint8'))
    dark = Image.new('RGBA', (S, S), HALO)
    dark.putalpha(ring)
    out = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    out.alpha_composite(dark)
    out.alpha_composite(layer)
    return out.resize((size, size), Image.LANCZOS)


def main():
    out = sys.argv[1] if len(sys.argv) > 1 else OUT
    src = Image.open(SRC).convert('RGBA')
    mark = src.crop(src.getbbox())                 # 裁掉四周透明边，徽记才撑得满
    imgs = [build(mark, s, **profile(s)) for s in SIZES]
    imgs[-1].save(out, format='ICO', sizes=[(s, s) for s in SIZES],
                  append_images=imgs[:-1])
    print('wrote', out, os.path.getsize(out), 'bytes', SIZES)
    # 托盘图标用的是 PNG（main.js 的 trayImage() 读 renderer/assets/tray*.png），
    # 换成同一套画法，右下角和任务栏上才是同一个标志。
    if os.path.dirname(os.path.abspath(out)) == ROOT:
        for s, name, frac, halo in ((32, 'tray.png', 1.02, 2), (16, 'tray16.png', 1.04, 1)):
            p = os.path.join(ROOT, 'renderer', 'assets', name)
            build_tray(mark, s, frac, halo).save(p)
            print('wrote', p, os.path.getsize(p), 'bytes')


if __name__ == '__main__':
    main()
