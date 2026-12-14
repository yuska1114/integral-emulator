# SPDX-License-Identifier: GPL-3.0-or-later
import sys,unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'n64'))
from verify_memory import limits,stack_pointer

def uleb(n):
 out=[]
 while n>127:out.append((n&127)|128);n>>=7
 return bytes([*out,n])
def module(initial,maximum):
 payload=bytes([1,1])+uleb(initial//65536)+uleb(maximum//65536)
 return b'\0asm\x01\0\0\0'+bytes([5])+uleb(len(payload))+payload
class MemoryLimitTests(unittest.TestCase):
 def test_real_wasm_memory_type_distinguishes_fixed_and_growing(self):
  for initial in (512*1048576,768*1048576):
   self.assertEqual(limits(module(initial,initial)),{'minimum':initial,'maximum':initial})
   self.assertEqual(limits(module(initial,2*1024**3)),{'minimum':initial,'maximum':2*1024**3})
 def test_stack_global_is_measured_from_the_linked_module(self):
  payload=bytes([1,0x7f,1,0x41])+uleb(239394096)+bytes([0x0b])
  self.assertEqual(stack_pointer(b'\0asm\x01\0\0\0'+bytes([6])+uleb(len(payload))+payload),239394096)
 def test_unexpected_binary_layout_is_rejected(self):
  with self.assertRaises(ValueError):limits(b'not wasm')
  with self.assertRaises(ValueError):stack_pointer(module(65536,65536))
