package com.demo.controller;

import com.demo.common.Page;
import com.demo.common.Result;
import com.demo.model.Order;
import com.demo.model.OrderCreateRequest;
import com.demo.model.OrderQuery;
import org.springframework.data.domain.Pageable;
import org.springframework.web.bind.annotation.*;

/**
 * 订单管理
 */
@RestController
@RequestMapping("/orders")
public class OrderController {

    /**
     * 分页查询订单
     * @param query 查询条件
     * @return 订单分页
     */
    @GetMapping("/page")
    public Result<Page<Order>> page(@ModelAttribute OrderQuery query, Pageable pageable) {
        return null;
    }

    /**
     * 表单创建订单
     * @param query 订单查询条件
     * @return 订单
     */
    @PostMapping("/form")
    public Result<Order> form(@ModelAttribute OrderQuery query) {
        return null;
    }

    /**
     * 创建订单
     * @param request 创建请求
     * @return 创建后的订单
     */
    @PostMapping("/create")
    public Result<Order> create(@RequestBody OrderCreateRequest request) {
        return null;
    }
}
