package com.demo.controller;

import com.demo.model.Item;
import com.demo.model.StringChild;
import com.demo.model.Wrapper;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.web.bind.annotation.*;

/**
 * 商品管理
 */
@RestController
@RequestMapping("/items")
public class ItemController {

    /**
     * 分页查询商品
     * @param keyword 关键字
     */
    @GetMapping("/page")
    public Page<Item> page(@RequestParam(required = false) String keyword, Pageable pageable) {
        return null;
    }

    /**
     * 泛型继承测试
     * @return 子类
     */
    @GetMapping("/child")
    public StringChild child() {
        return null;
    }

    /**
     * 嵌套类型测试
     * @return 嵌套对象
     */
    @GetMapping("/nested")
    public Wrapper.Inner nested() {
        return null;
    }
}
