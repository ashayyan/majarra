"""WCAG 2.x contrast check for the Majarra pixel palette."""
def L(h):
    h = h.lstrip('#')
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    c = [x / 12.92 if x <= 0.03928 else ((x + 0.055) / 1.055) ** 2.4 for x in c]
    return .2126 * c[0] + .7152 * c[1] + .0722 * c[2]


def cr(a, b):
    a, b = L(a), L(b)
    return (max(a, b) + .05) / (min(a, b) + .05)


dark = dict(night='#0B0A1A', surface='#17142E', raised='#231E42')
dfg = dict(canopus='#FFF4D6', sand='#D9CBB0', muted='#A0927C', gold='#E8B04B',
           oasis='#4FB89A', ember='#EE7A5F', sky='#79B2E6', rose='#D58AB0', line='#3A3264')
light = dict(dune='#F7EFDF', paper='#FFF9EC')
lfg = dict(ink='#1A1633', ink2='#4A4268', gold='#8A5A00', oasis='#1F6B55',
           ember='#B23A22', sky='#2A5F95', rose='#8E3D66', line='#CDBE9E')

for b, bv in dark.items():
    print('DARK', b, [(k, round(cr(v, bv), 2)) for k, v in dfg.items()])
for b, bv in light.items():
    print('LIGHT', b, [(k, round(cr(v, bv), 2)) for k, v in lfg.items()])
print('night on gold (button label)', round(cr('#0B0A1A', '#E8B04B'), 2))
print('paper on lightgold (button label)', round(cr('#FFF9EC', '#8A5A00'), 2))
